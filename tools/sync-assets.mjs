#!/usr/bin/env node
// Copies only the Act 1 assets that the game uses from the source folders
// ("CARDS/ACT 1", "AUDIO CLIPS", "FONTS") into a clean, URL-safe "assets/" folder.
// Usage: node tools/sync-assets.mjs
import { mkdir, copyFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ACT1 = 'CARDS/ACT 1';

const FILES = [
  // cards & table
  [`${ACT1}/Base Card/card_empty.png`, 'assets/cards/card_empty.png'],
  [`${ACT1}/Base Card/card_back.png`, 'assets/cards/card_back.png'],
  [`${ACT1}/Base Card/card_back_squirrel.png`, 'assets/cards/card_back_squirrel.png'],
  [`${ACT1}/card_leshy_deathcard.png`, 'assets/cards/card_leshy.png'],
  [`${ACT1}/card_slot.png`, 'assets/ui/card_slot.png'],
  [`${ACT1}/Misc/card_slot_sacrifice.png`, 'assets/ui/card_slot_sacrifice.png'],
  [`${ACT1}/Misc/attack_mark.png`, 'assets/ui/attack_mark.png'],
  // blood costs
  [`${ACT1}/Costs/cost_1blood.png`, 'assets/costs/cost_1blood.png'],
  [`${ACT1}/Costs/cost_2blood.png`, 'assets/costs/cost_2blood.png'],
  [`${ACT1}/Costs/cost_3blood.png`, 'assets/costs/cost_3blood.png'],
  // sigils
  [`${ACT1}/Sigils/ability_flying.png`, 'assets/sigils/ability_flying.png'],
  [`${ACT1}/Sigils/ability_sharp.png`, 'assets/sigils/ability_sharp.png'],
  [`${ACT1}/Sigils/ability_splitstrike.png`, 'assets/sigils/ability_splitstrike.png'],
  [`${ACT1}/Sigils/ability_deathtouch.png`, 'assets/sigils/ability_deathtouch.png'],
  [`${ACT1}/Sigils/ability_tristrike.png`, 'assets/sigils/ability_tristrike.png'],
];

// portraits used by the cards in js/data.js
const PORTRAITS = [
  'squirrel', 'opossum', 'stoat', 'bullfrog', 'mantis', 'sparrow', 'porcupine', 'adder',
  'fieldmice', 'coyote', 'wolf', 'raven', 'direwolf', 'wolverine', 'vulture', 'mantisgod',
  'grizzly', 'moose',
];
for (const p of PORTRAITS) {
  FILES.push([`${ACT1}/Portraits/portrait_${p}.png`, `assets/portraits/portrait_${p}.png`]);
}

// fonts (Latin only – used for numbers and the logo; Russian text uses a serif stack)
const FONTS = ['HEAVYWEI.TTF', 'DAGGERSQUARE.ttf', 'vicioushunger.ttf'];
for (const f of FONTS) {
  FILES.push([`FONTS/${f}`, `assets/fonts/${f}`]);
}

// voices (no Leshy voice in the repo – text only for him)
const AUDIO = [];
for (let i = 1; i <= 8; i++) {
  AUDIO.push([`AUDIO CLIPS/tradervoice/tradervoice_calm#${i}.wav`, `assets/audio/trader_${i}.wav`]);
}
const LUKE = {
  luke_win_1: 'VO_wooo.wav', luke_win_2: 'VO_yes.wav', luke_win_3: 'VO_beatleshy.wav',
  luke_lose_1: 'VO_damnit.wav', luke_lose_2: 'VO_goddamnit.wav', luke_lose_3: 'VO_sickofboss.wav',
  luke_hit_1: 'VO_shit.wav', luke_hit_2: 'VO_wtfisthis.wav', luke_hit_3: 'VO_woah.wav', luke_hit_4: 'VO_oop.wav',
};
for (const [name, file] of Object.entries(LUKE)) {
  AUDIO.push([`AUDIO CLIPS/lukevoice/${file}`, `assets/audio/${name}.wav`]);
}
FILES.push(...AUDIO);

let copied = 0;
let bytes = 0;
const missing = [];
for (const [src, dst] of FILES) {
  const from = join(ROOT, src);
  const to = join(ROOT, dst);
  try {
    await stat(from);
  } catch {
    missing.push(src);
    continue;
  }
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to);
  copied++;
  bytes += (await stat(to)).size;
}

console.log(`sync-assets: copied ${copied}/${FILES.length} files (${(bytes / 1048576).toFixed(2)} MB) into assets/`);
if (missing.length) {
  console.error('sync-assets: missing source files:\n  ' + missing.join('\n  '));
  process.exit(1);
}
