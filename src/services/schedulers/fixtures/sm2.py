"""What Anki's SM-2 gives each button, for sm2.test.js.

Sets up cards in every state (new, learning, review on time, late and early,
relearning) under Anki's default deck options and under unusual ones, asks
Anki for each card's next states, and writes them to sm2.json in the
scheduler's own terms (sm2.js). Fuzz is off (ANKI_TEST_MODE), so the
intervals are exact.

  ANKI_TEST_MODE=1 python -I src/services/schedulers/fixtures/sm2.py \
      src/services/schedulers/fixtures/sm2.json

with Anki's Python package (pip install anki) in that Python.
"""

import json
import os
import sys
import tempfile

import anki.collection  # noqa: F401 (loads the scheduler without a cycle)
from anki.collection import Collection

if not os.environ.get("ANKI_TEST_MODE"):
    sys.exit("Set ANKI_TEST_MODE=1, so Anki leaves out fuzz")

out = sys.argv[1]
col = Collection(os.path.join(tempfile.mkdtemp(), "sm2.anki2"))
col.set_config("fsrs", False)
TODAY = col.sched.today

# Deck options, in Anki's terms and in sm2.js's (ms for steps)
OPTIONS = {
    "default": {
        "new": {"delays": [1.0, 10.0], "ints": [1, 4, 0], "initialFactor": 2500},
        "rev": {"hardFactor": 1.2, "ease4": 1.3, "ivlFct": 1.0, "maxIvl": 36500},
        "lapse": {"delays": [10.0], "mult": 0.0, "minInt": 1},
    },
    # Three steps, one longer than a day; no relearning steps; Hard no
    # longer than the interval; a lapse keeps half; a low maximum
    "unusual": {
        "new": {
            "delays": [5.0, 30.0, 2880.0],
            "ints": [2, 5, 0],
            "initialFactor": 2300,
        },
        "rev": {"hardFactor": 1.0, "ease4": 1.5, "ivlFct": 0.8, "maxIvl": 50},
        "lapse": {"delays": [], "mult": 0.5, "minInt": 2},
    },
}


def app_options(o):
    return {
        "learnSteps": [round(m * 60000) for m in o["new"]["delays"]],
        "relearnSteps": [round(m * 60000) for m in o["lapse"]["delays"]],
        "graduatingInterval": o["new"]["ints"][0],
        "easyInterval": o["new"]["ints"][1],
        "startingEase": o["new"]["initialFactor"] / 1000,
        "hardMultiplier": o["rev"]["hardFactor"],
        "easyBonus": o["rev"]["ease4"],
        "intervalModifier": o["rev"]["ivlFct"],
        "maxInterval": o["rev"]["maxIvl"],
        "lapseMultiplier": o["lapse"]["mult"],
        "minimumLapseInterval": o["lapse"]["minInt"],
    }


decks = {}
for name, o in OPTIONS.items():
    conf = col.decks.add_config_returning_id(name)
    conf = col.decks.get_config(conf)
    for group, values in o.items():
        conf[group].update(values)
    col.decks.update_config(conf)
    did = col.decks.id(name)
    deck = col.decks.get(did)
    deck["conf"] = conf["id"]
    col.decks.save(deck)
    decks[name] = did

basic = col.models.by_name("Basic")


def new_card(options):
    note = col.new_note(basic)
    note["Front"] = f"card {len(col.find_cards(''))}"
    col.add_note(note, decks[options])
    return note.cards()[0]


def at_from_left(left, steps):
    return len(steps) - (left % 1000)


def flat(state, steps, relearn_steps):
    """A next state in sm2.js's terms."""
    if state.WhichOneof("kind") == "filtered":
        normal = state.filtered.rescheduling.original_state
    else:
        normal = state.normal
    kind = normal.WhichOneof("kind")
    if kind == "review":
        r = normal.review
        return {
            "phase": "review",
            "days": r.scheduled_days,
            "factor": round(r.ease_factor, 3),
        }
    if kind == "learning":
        l = normal.learning
        return {
            "phase": "learning",
            "at": at_from_left(l.remaining_steps, steps),
            "secs": l.scheduled_secs,
        }
    if kind == "relearning":
        rl = normal.relearning
        return {
            "phase": "relearning",
            "at": at_from_left(rl.learning.remaining_steps, relearn_steps),
            "secs": rl.learning.scheduled_secs,
            "days": rl.review.scheduled_days,
            "factor": round(rl.review.ease_factor, 3),
        }
    raise ValueError(kind)


cases = []


def add_case(name, options, card, state):
    o = OPTIONS[options]
    states = col._backend.get_scheduling_states(card.id)
    steps, relearn = o["new"]["delays"], o["lapse"]["delays"]
    cases.append(
        {
            "name": name,
            "options": options,
            "state": state,
            "next": {
                button: flat(getattr(states, button), steps, relearn)
                for button in ("again", "hard", "good", "easy")
            },
        }
    )


for options, o in OPTIONS.items():
    steps = o["new"]["delays"]
    relearn = o["lapse"]["delays"]

    add_case(f"{options}: new", options, new_card(options), {"phase": "new"})

    for at in range(len(steps)):
        card = new_card(options)
        card.type = card.queue = 1
        card.left = len(steps) - at
        card.due = int(col.sched.day_cutoff) - 60
        col.update_card(card)
        add_case(
            f"{options}: learning step {at}",
            options,
            card,
            {"phase": "learning", "at": at},
        )

    for ivl in (1, 2, 5, 10, 30, 100, 1000, 30000):
        for factor in (1300, 2500, 2850):
            for late in (0, 1, 4, 30):
                card = new_card(options)
                card.type = card.queue = 2
                card.ivl, card.factor = ivl, factor
                card.due = TODAY - late
                col.update_card(card)
                add_case(
                    f"{options}: review {ivl}d, ease {factor}, {late}d late",
                    options,
                    card,
                    {
                        "phase": "review",
                        "scheduledDays": ivl,
                        "elapsedDays": ivl + late,
                        "factor": factor / 1000,
                    },
                )

    # Reviewed early: only in a filtered deck that reschedules
    for ivl, early in ((10, 3), (10, 8), (30, 20), (100, 1), (2, 1)):
        card = new_card(options)
        card.type = card.queue = 2
        card.ivl, card.factor = ivl, 2500
        card.due = TODAY + early
        col.update_card(card)
        fid = col.decks.new_filtered(f"early {options} {ivl} {early}")
        filtered = col.decks.get(fid)
        filtered["terms"] = [[f"cid:{card.id}", 100, 0]]
        filtered["resched"] = True
        col.decks.save(filtered)
        col.sched.rebuild_filtered_deck(fid)
        add_case(
            f"{options}: review {ivl}d, {early}d early",
            options,
            col.get_card(card.id),
            {
                "phase": "review",
                "scheduledDays": ivl,
                "elapsedDays": ivl - early,
                "factor": 2.5,
            },
        )

    for at in range(len(relearn)):
        for ivl in (1, 5):
            card = new_card(options)
            card.type, card.queue = 3, 1
            card.left = len(relearn) - at
            card.ivl, card.factor = ivl, 2300
            card.due = int(col.sched.day_cutoff) - 60
            col.update_card(card)
            add_case(
                f"{options}: relearning step {at}, back to {ivl}d",
                options,
                card,
                {"phase": "relearning", "at": at, "days": ivl, "factor": 2.3},
            )

with open(out, "w") as f:
    json.dump(
        {
            "anki": anki.buildinfo.version,
            "options": {name: app_options(o) for name, o in OPTIONS.items()},
            "cases": cases,
        },
        f,
        indent=1,
    )
print(f"{len(cases)} cases from Anki {anki.buildinfo.version}")
