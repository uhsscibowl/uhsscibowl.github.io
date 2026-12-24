"""Who can see, edit and manage each packet.

* Edit access: everyone on the packet's access list (people, and members of listed schools).
  A new packet's list is its own school.  Packets of a deactivated school are community
  packets: every signed-in person can edit them, and only the admin manages them.
* Managers (share, publish, rename, delete, tag): captains of the owning school who have edit
  access; if no such captain exists, every captain of the owning school.
* Viewing: unpublished packets are visible to editors and managers.  A published packet is
  visible to its audience (everyone, or the chosen schools and people) and to its managers.
* Published packets are archived: nobody edits their content.
* The admin sees every packet, read-only (troubleshooting).
* Each active school has one Dump packet (kind 'dump'): an unordered heap of questions taken out of packets,
  edited by the school's members; it cannot be renamed, shared, published or deleted.

Everything a request needs is loaded in one database round trip.
"""
from .util import ApiError

PACKET_SQL = ("SELECT p.*, s.active AS school_active, s.name AS school_name, s.slug AS school_slug "
              "FROM packets p JOIN schools s ON s.id = p.school_id")


class Perms:
    def __init__(self, db, me):
        self.db, self.me = db, me
        self.ed, self.aud, self.caps, self.rel = {}, {}, {}, {}

    def _load(self, where="", args=()):
        """Packets matching `where`, plus their access lists and the owning schools' captains."""
        sub = f"SELECT id FROM packets p {where}" if where else "SELECT id FROM packets"
        pk, eds, aud, caps, allc, rel = self.db.many([
            (PACKET_SQL + (" " + where if where else ""), args),
            (f"SELECT packet_id, school_id, person_id, group_id FROM packet_editors WHERE packet_id IN ({sub})", args),
            (f"SELECT packet_id, school_id, person_id, group_id FROM packet_audience WHERE packet_id IN ({sub})", args),
            (f"SELECT id, school_id FROM people WHERE role = 'captain' AND deleted_at IS NULL AND school_id IN "
             f"(SELECT school_id FROM packets p {where})" if where else
             "SELECT id, school_id FROM people WHERE role = 'captain' AND deleted_at IS NULL", args),
            ("SELECT id FROM people_groups WHERE kind = 'allcaptains'", ()),
            (f"SELECT packet_id, by_school, school_id, person_id, group_id FROM packet_releases WHERE packet_id IN ({sub})", args),
        ])
        for r in rel:
            self.rel.setdefault(r["packet_id"], []).append(r)
        self.allcaps = allc[0]["id"] if allc else None
        for r in eds:
            self.ed.setdefault(r["packet_id"], []).append(r)
        for r in aud:
            self.aud.setdefault(r["packet_id"], []).append(r)
        for r in caps:
            self.caps.setdefault(r["school_id"], []).append(r["id"])
        return pk

    def _hit(self, rows, person_id, school_id):
        groups = self.me.p.get("groups") or set() if person_id == self.me.id else set()
        return any((r["person_id"] is not None and r["person_id"] == person_id) or
                   (r["school_id"] is not None and school_id is not None and r["school_id"] == school_id) or
                   (r.get("group_id") is not None and r["group_id"] in groups) for r in rows)

    def managers(self, pkt):
        caps = self.caps.get(pkt["school_id"], [])
        listed = [c for c in caps if self._hit(self.ed.get(pkt["id"], []), c, pkt["school_id"])]
        return listed or caps

    def annotate(self, pkts):
        me = self.me
        for p in pkts:
            community = not p["school_active"]
            ed, aud = self.ed.get(p["id"], []), self.aud.get(p["id"], [])
            if me.admin:
                editor, manage = False, community
            else:
                manage = (not community and me.captain and me.school_id == p["school_id"] and me.id in self.managers(p))
                # those who manage a packet can always edit it (a student's packet lists only the student)
                editor = community or self._hit(ed, me.id, me.school_id) or manage
            # published to every captain: the audience is just the all-captains group
            caps_only = p["audience"] == "captains" or (p["audience"] == "chosen" and aud and all(r.get("group_id") == self.allcaps for r in aud))
            if me.admin:
                view = True              # the admin sees every packet (read-only), for troubleshooting
            elif p["published_at"]:
                # "captains": every captain of every school (including captains added later), and the publishing
                # school's own students
                # ... or released to them by a captain of their own school
                view = (manage or p["audience"] == "everyone" or (caps_only and (me.captain or me.school_id == p["school_id"]))
                        or self._hit(aud, me.id, me.school_id)
                        or self._hit([r for r in self.rel.get(p["id"], []) if r["by_school"] == me.school_id], me.id, me.school_id))
            else:
                view = editor or manage
            if p.get("kind") == "deleted":   # a school's deleted questions: its captains only (the admin can look)
                mine = me.captain and me.school_id == p["school_id"]
                view, editor, manage = me.admin or mine, mine, False
            if caps_only:
                p["audience"] = "captains"
            p.update(community=community, can_view=bool(view), can_edit=bool(editor and not p["published_at"] and not me.admin),
                     can_manage=bool(manage), is_editor=bool(editor))
        return pkts

    def packet(self, pid, need="view"):
        rows = self._load("WHERE p.id = ?", (pid,))
        if not rows:
            raise ApiError(404, "no_packet")
        p = self.annotate(rows)[0]
        if not p["can_view"] or (need == "edit" and not p["can_edit"]) or (need == "manage" and not p["can_manage"]):
            raise ApiError(403, "no_access" if p["can_view"] else "no_packet")
        return p

    def packets(self, ids):
        """Several packets at once (all must be visible)."""
        ids = [int(i) for i in ids]
        if not ids:
            return []
        rows = {r["id"]: r for r in self.annotate(self._load(f"WHERE p.id IN ({','.join('?' * len(ids))})", tuple(ids)))}
        out = []
        for i in ids:
            if i not in rows or not rows[i]["can_view"]:
                raise ApiError(404, "no_packet")
            out.append(rows[i])
        return out

    def visible_packets(self):
        return [p for p in self.annotate(self._load()) if p["can_view"]]

    def lists(self, pid):
        return {"ed": self.ed.get(pid, []), "aud": self.aud.get(pid, [])}


def require_captain(me):
    if not me.captain:
        raise ApiError(403, "captains_only")


def require_admin(me):
    if not me.admin:
        raise ApiError(403, "admin_only")


def require_person(me):
    if me.admin or not me.id:
        raise ApiError(403, "people_only")
