"""A week in Anki, for the Anki import tests.

Imports the sample package the export test writes, uses it as someone trying
Anki would (grades, an edit, new notes, a flag, a suspension, a new due date,
FSRS on), then exports it the ways Anki can. The import test reads the
packages and checks what it gets against what Anki itself says (trial.json).

    TZ=UTC ANKI_EXPORT_OUT=/tmp/sample.apkg npx vitest run export
    python -m venv venv && venv/bin/pip install anki
    TZ=UTC venv/bin/python -I src/services/anki/fixtures/trial.py \
        /tmp/sample.apkg src/services/anki/fixtures

Times are real (Anki grades "now"), so the packages are regenerated as a set.
"""

import json
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

from anki.collection import (
    Collection,
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
)
from anki.scheduler.v3 import CardAnswer


def png(rgb):
    """A valid 1x1 PNG of one colour"""
    import struct, zlib

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"\x00" + bytes(rgb)))
        + chunk(b"IEND", b"")
    )

sample, out_dir = sys.argv[1], sys.argv[2]
colpkg = sys.argv[3] if len(sys.argv) > 3 else None

col = Collection(os.path.join(tempfile.mkdtemp(), "trial.anki2"))
col.import_anki_package(
    ImportAnkiPackageRequest(
        package_path=sample,
        options=ImportAnkiPackageOptions(with_scheduling=True),
    )
)
col.set_config("fsrs", True)


def card_of(guid, ord):
    nid = col.db.scalar("select id from notes where guid = ?", guid)
    return col.get_card(col.db.scalar("select id from cards where nid = ? and ord = ?", nid, ord))


def answer(card, rating):
    card.start_timer()
    states = col._backend.get_scheduling_states(card.id)
    col.sched.answer_card(col.sched.build_answer(card=card, states=states, rating=rating))


# Grades: Easy on an overdue review card, Good on a relearning card, Again on
# a review card (a lapse), Good on a new card (into learning)
answer(card_of("note-basic", 0), CardAnswer.EASY)
answer(card_of("note-cloze", 0), CardAnswer.GOOD)
answer(card_of("note-misc", 0), CardAnswer.AGAIN)
answer(card_of("note-basic", 1), CardAnswer.GOOD)

# Then a new due date for the cloze card: its newest log row is "Manual"
col.sched.set_due_date([card_of("note-cloze", 0).id], "3")

# A suspension and a flag (orange)
col.sched.suspend_cards([card_of("note-cloze", 1).id])
col.set_user_flag_for_cards(2, [card_of("note-misc", 0).id])

# An edit in Anki's editor (rich text), and the star taken off
note = card_of("note-basic", 0).note()
note["Back"] = "Energy <b>currency</b>&nbsp;of the cell<div>Made in &lt;mitochondria&gt;</div>"
note.tags = ["biology"]
col.update_note(note)

# New notes: a basic one with an image in an exported deck, then graded; a
# cloze one in a new deck
image = col.media.write_data(
    "ribosome.png",
    png((20, 160, 140)),
)
basic = col.new_note(col.models.by_name("Basic"))
basic["Front"] = "What is a ribosome?"
basic["Back"] = f'Protein factory<br><img src="{image}">'
basic.guid = "anki-basic-guid"
col.add_note(basic, col.decks.id_for_name("Bio::Cells::Organelles"))
answer(basic.cards()[0], CardAnswer.GOOD)

cloze = col.new_note(col.models.by_name("Cloze"))
cloze["Text"] = "Water is {{c1::H<sub>2</sub>O}} and salt {{c2::NaCl}}"
cloze.guid = "anki-cloze-guid"
col.add_note(cloze, col.decks.id("Chem::Basics"))

# What Anki says about each card, for the test
today = col.sched.today
now = datetime.now()
anki_today = (now - timedelta(hours=col.get_config("rollover", 4))).date()
expected = {"rollover": col.get_config("rollover", 4), "cards": []}
for cid in col.find_cards(""):
    card = col.get_card(cid)
    note = card.note()
    if card.queue in (2, 3) or (card.queue == -1 and card.type == 2):
        due = (anki_today + timedelta(days=card.due - today)).isoformat()
    elif card.queue == 1:
        due = datetime.fromtimestamp(card.due).isoformat()
    else:
        due = None
    expected["cards"].append(
        {
            "guid": note.guid,
            "ord": card.ord,
            "deck": col.decks.name(card.did),
            "type": card.type,
            "queue": card.queue,
            "due": due,
            "ivl": card.ivl,
            "factor": card.factor,
            "flags": card.flags,
            "tags": note.tags,
            "fields": list(note.fields),
            "memory": (
                {"s": card.memory_state.stability, "d": card.memory_state.difficulty}
                if card.memory_state
                else None
            ),
            "revlog": [
                {"id": r[0], "ease": r[1], "ivl": r[2], "type": r[3]}
                for r in col.db.all(
                    "select id, ease, ivl, type from revlog where cid = ? order by id", cid
                )
            ],
        }
    )
with open(os.path.join(out_dir, "trial.json"), "w") as f:
    json.dump(expected, f, indent="\t", ensure_ascii=False)
    f.write("\n")

for name, legacy in (("trial.apkg", False), ("trial-legacy.apkg", True)):
    col.export_anki_package(
        out_path=os.path.join(out_dir, name),
        options=ExportAnkiPackageOptions(
            with_scheduling=True, with_deck_configs=False, with_media=True, legacy=legacy
        ),
        limit=None,
    )
if colpkg:
    col.export_collection_package(colpkg, include_media=True, legacy=False)
col.close()
