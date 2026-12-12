"""Who can see, edit and manage each packet.

* Edit access: everyone on the packet's access list (people, and members of listed schools).
  A new packet's list is its own school.  Packets of a deactivated school are community
  packets: every signed-in person can edit them, and only the admin manages them.
* Managers (share, publish, rename, delete, tag): captains of the owning school who have edit
  access; if no such captain exists, every captain of the owning school.
* Viewing: unpublished packets are visible to editors and managers.  A published packet is
  visible to its audience (everyone, or the chosen schools and people) and to its managers.
* Published packets are archived: nobody edits their content.
"""
from .util import ApiError


class Perms:
    def __init__(self, db, me):
        self.db, self.me = db, me
        self._cache = {}

    # ------------------------------------------------------------ loading
    def _lists(self, pids):
        need = [p for p in pids if p not in self._cache]
        if need:
            marks = ",".join("?" * len(need))
            eds = self.db.all(f"SELECT packet_id, school_id, person_id FROM packet_editors WHERE packet_id IN ({marks})", *need)
            aud = self.db.all(f"SELECT packet_id, school_id, person_id FROM packet_audience WHERE packet_id IN ({marks})", *need)
            for p in need:
                self._cache[p] = {"ed": [], "aud": []}
            for r in eds:
                self._cache[r["packet_id"]]["ed"].append(r)
            for r in aud:
                self._cache[r["packet_id"]]["aud"].append(r)
        return self._cache

    def _captains(self, school_id):
        key = ("cap", school_id)
        if key not in self._cache:
            self._cache[key] = [r["id"] for r in self.db.all(
                "SELECT id FROM people WHERE school_id = ? AND role = 'captain' AND deleted_at IS NULL", school_id)]
        return self._cache[key]

    @staticmethod
    def _hit(rows, person_id, school_id):
        return any((r["person_id"] is not None and r["person_id"] == person_id) or
                   (r["school_id"] is not None and school_id is not None and r["school_id"] == school_id) for r in rows)

    # ------------------------------------------------------------ rules
    def managers(self, pkt):
        caps = self._captains(pkt["school_id"])
        ed = self._lists([pkt["id"]])[pkt["id"]]["ed"]
        listed = [c for c in caps if self._hit(ed, c, pkt["school_id"])]
        return listed or caps

    def annotate(self, pkts):
        """Add can_view / can_edit / can_manage to each packet dict (needs id, school_id,
        school_active, published_at, audience)."""
        me = self.me
        self._lists([p["id"] for p in pkts])
        for p in pkts:
            community = not p["school_active"]
            lists = self._cache[p["id"]]
            if me.admin:
                editor = False
                manage = community
            else:
                editor = community or self._hit(lists["ed"], me.id, me.school_id)
                manage = (not community and me.captain and me.school_id == p["school_id"]
                          and me.id in self.managers(p))
            if p["published_at"]:
                view = (manage or p["audience"] == "everyone" or
                        (not me.admin and self._hit(lists["aud"], me.id, me.school_id)))
            else:
                view = editor or manage
            p["community"] = community
            p["can_view"] = bool(view)
            p["can_edit"] = bool(editor and not p["published_at"] and not me.admin)
            p["can_manage"] = bool(manage)
            p["is_editor"] = bool(editor)
        return pkts

    def packet(self, pid, need="view"):
        p = self.db.one("SELECT p.*, s.active AS school_active, s.name AS school_name, s.slug AS school_slug "
                        "FROM packets p JOIN schools s ON s.id = p.school_id WHERE p.id = ?", pid)
        if not p:
            raise ApiError(404, "no_packet")
        self.annotate([p])
        if not p["can_view"] or (need == "edit" and not p["can_edit"]) or (need == "manage" and not p["can_manage"]):
            raise ApiError(403, "no_access" if p["can_view"] else "no_packet")
        return p

    def visible_packets(self):
        rows = self.db.all("SELECT p.*, s.active AS school_active, s.name AS school_name, s.slug AS school_slug "
                           "FROM packets p JOIN schools s ON s.id = p.school_id")
        return [p for p in self.annotate(rows) if p["can_view"]]

    def lists(self, pid):
        return self._lists([pid])[pid]


def require_captain(me):
    if not me.captain:
        raise ApiError(403, "captains_only")


def require_admin(me):
    if not me.admin:
        raise ApiError(403, "admin_only")


def require_person(me):
    if me.admin or not me.id:
        raise ApiError(403, "people_only")
