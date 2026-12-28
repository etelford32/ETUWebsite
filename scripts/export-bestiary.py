#!/usr/bin/env python3
"""Export the game's bestiary for the website's /bestiary page.

The game's own code is run headless, so the entries, tabs and pictures are the
ones Cyl's Bestiary shows in game, not copies kept by hand:

  etu.memory.bestiary       BESTIARY_CATALOG, category order, renamed ids
  etu.ui.bestiary_page      category labels, race tabs, which icon an entry has
  etu.ui.bestiary_icons     the icon itself, and its silhouette while locked

Needs a checkout of the game repo (etelford32/ETU) and:

    pip install pygame-ce pillow
    python3 scripts/export-bestiary.py --game /path/to/ETU

Writes src/lib/bestiary/catalog.json and public/bestiary/*.webp. Both are
generated: change the game, or the rules below, and re-run.

This repository is public, so what it may say about a unit is limited (the
same rule as src/data/bosses.ts and src/data/factions.ts: no stats, no how
they fight):

  * danger tier, scan time, Construct keys and match tokens are never exported;
  * an entry that can fight ships the opening line of Cyl's notes only, and a
    boss with a page in src/data/bosses.ts ships none (the site shows that
    page's tagline);
  * WITHHELD entries, not announced on the site yet, ship no name, id or
    notes: only a hash of the id, the locked hint and the picture. A player
    who has scanned one still sees its name, which comes from their own save.

Pictures are named after their contents, so a file name says nothing about
the entry and a changed picture gets a new URL.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from io import BytesIO
from pathlib import Path

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")
os.environ.setdefault("PYGAME_HIDE_SUPPORT_PROMPT", "1")

SITE = Path(__file__).resolve().parent.parent
CATALOG = SITE / "src" / "lib" / "bestiary" / "catalog.json"
IMAGES = SITE / "public" / "bestiary"
ICON_SIZE = 128

# Not announced on the website yet, as key_for(entry_id): the ids are names too,
# and this file is public. Remove a key to publish that entry; the run stops if a
# key matches nothing in the game any more.
WITHHELD = {
    "49f2f1c9dfab75d4",
    "40ef72df5fc32952",
    "a7b06a642888d4c0",
    "8986e6d2e7d49222",
    "1518bd406ecf10f6",
    "784f51a21fc1269b",
    "57214d20074e64d4",
    "1c7119fd34a11f58",
    "bb00f7dab73c9ab5",
    "4e18631cf85279f5",
    "81fe3c437edc8dca",
    "55f99b2e1d9677a0",
}

# Scenery: nothing here to give away about a fight.
OPEN_CATEGORIES = {"celestial", "anomaly", "hazard"}
# Harmless by danger tier, but their notes describe what they do in a fight.
TRIM_ANYWAY = {"terran_prophet"}
# The opening line is cut at a colon, where the notes turn to weapons. These
# stay whole: after the colon is character, not combat.
KEEP_WHOLE_LINE = {
    "fungal_warrior", "lumari_station_awake", "nova_crownhold", "nova_wizard", "station_defender", "voltrex",
}
# The opening line alone says too little.
NOTES = {
    "solar_shade": "A kite of autoforged plate orbiting a star.",
}


def key_for(entry_id: str) -> str:
    return hashlib.sha256(entry_id.encode()).hexdigest()[:16]


def notes_for(entry) -> str:
    """What the website may say about an entry, from Cyl's own notes."""
    if entry.entry_id in NOTES:
        return NOTES[entry.entry_id]
    text = " ".join(entry.blurb.replace(" -- ", " — ").split())
    fights = entry.danger_tier > 0 and entry.category not in OPEN_CATEGORIES
    if not fights and entry.entry_id not in TRIM_ANYWAY:
        return text
    line = re.split(r"(?<=[.!?])\s", text)[0]
    if entry.entry_id not in KEEP_WHOLE_LINE and ": " in line:
        line = line.split(": ")[0] + "."
    return line


def bosses_on_site() -> set[str]:
    """Entry ids of the bosses the website already describes in its own words."""
    source = (SITE / "src" / "data" / "bosses.ts").read_text(encoding="utf-8")
    slugs = re.findall(r'^    id: "([a-z0-9-]+)",$', source, re.MULTILINE)
    if not slugs:
        sys.exit("found no bosses in src/data/bosses.ts")
    return {slug.replace("-", "_") for slug in slugs}


def save_picture(pygame, Image, surface) -> str:
    size = surface.get_size()
    image = Image.frombytes("RGBA", size, pygame.image.tobytes(surface, "RGBA"))
    out = BytesIO()
    image.save(out, "WEBP", quality=88, method=6)
    data = out.getvalue()
    name = hashlib.sha256(data).hexdigest()[:16] + ".webp"
    (IMAGES / name).write_bytes(data)
    return name


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--game", required=True, type=Path, help="checkout of etelford32/ETU")
    game = parser.parse_args().game.resolve()
    if not (game / "src" / "etu" / "memory" / "bestiary.py").is_file():
        parser.error(f"{game} is not a checkout of the game")
    sys.path.insert(0, str(game / "src"))

    import pygame
    from PIL import Image

    from etu.memory import bestiary
    from etu.ui import bestiary_icons, bestiary_page

    pygame.display.init()
    pygame.display.set_mode((64, 64))

    IMAGES.mkdir(parents=True, exist_ok=True)
    for old in IMAGES.glob("*.webp"):
        old.unlink()

    stale = WITHHELD - {key_for(entry_id) for entry_id in bestiary.BESTIARY_CATALOG}
    if stale:
        sys.exit(f"WITHHELD keys that match no entry (renamed in the game?): {sorted(stale)}")

    labels = dict(bestiary_page.RACES)
    described = bosses_on_site()
    entries = []
    for entry_id, entry in bestiary.BESTIARY_CATALOG.items():
        icon = bestiary_page.icon_for(entry_id, entry.category, entry.kind, entry.name)
        race = bestiary_page.race_for(entry_id, entry.category, icon)
        row = {
            "category": entry.category,
            "hint": entry.locked_hint,
            "icon": save_picture(pygame, Image, bestiary_icons.tile_icon(pygame, icon, ICON_SIZE)),
            "silhouette": save_picture(pygame, Image, bestiary_icons.tile_icon(pygame, icon, ICON_SIZE, locked=True)),
        }
        if key_for(entry_id) in WITHHELD:
            entries.append({"key": key_for(entry_id), **row})
            continue
        if race in labels:
            row["race"] = race
        notes = {} if entry_id in described else {"notes": notes_for(entry)}
        entries.append({"id": entry_id, "name": entry.name, "rarity": entry.rarity, **notes, **row})

    unfiled = bestiary_page.icon_for("", bestiary_page.UNKNOWN_CATEGORY)

    used = {entry.get("race") for entry in entries}
    commit = subprocess.run(["git", "-C", str(game), "rev-parse", "HEAD"], capture_output=True, text=True, check=True)
    catalog = {
        "_generated": "by scripts/export-bestiary.py from the game; do not edit by hand",
        "source": {"repository": "etelford32/ETU", "commit": commit.stdout.strip()},
        "schema_version": bestiary.BESTIARY_PROGRESS_SCHEMA_VERSION,
        "categories": [
            {"id": category, "label": bestiary_page.CATEGORY_LABELS[category]}
            for category in bestiary_page.CATEGORY_ORDER
        ],
        "races": [{"id": race, "label": label} for race, label in bestiary_page.RACES if race in used],
        "renamed": dict(bestiary._LEGACY_ENTRY_IDS),
        # Something Cyl scanned that has no entry in the catalog.
        "unfiled": {
            "label": bestiary_page._UNKNOWN_LABEL,
            "icon": save_picture(pygame, Image, bestiary_icons.tile_icon(pygame, unfiled, ICON_SIZE)),
        },
        "entries": entries,
    }
    CATALOG.parent.mkdir(parents=True, exist_ok=True)
    CATALOG.write_text(json.dumps(catalog, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

    withheld = sum("key" in entry for entry in entries)
    pictures = list(IMAGES.glob("*.webp"))
    print(f"{len(entries)} entries ({withheld} withheld), {len(pictures)} pictures, "
          f"{sum(p.stat().st_size for p in pictures) // 1024} KB, from {catalog['source']['commit'][:9]}")


if __name__ == "__main__":
    main()
