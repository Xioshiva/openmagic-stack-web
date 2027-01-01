// The engine's own starter set. See packs/README.md for what a pack is.
import commander from './starter-commander.js'

const decks = {
  'Red and green: creatures and burn': `16 Mountain
8 Forest
4 Ember Bolt
4 Rushing Raider
4 Forge Duelist
4 Wildfire Burst
4 Grove Mystic
4 Timber Bear
4 Trampling Boar
4 Sudden Growth
4 Iron Blade`,
  'White, black and blue: fliers and control': `10 Plains
8 Swamp
6 Island
4 Dawn Recruit
4 Banner Captain
4 Lifebinder Acolyte
2 Radiant Judgment
4 Mist Drake
4 Deny
3 Deep Study
4 Night Stalker
4 Venomous Asp
3 Grave Chorus`,
  'White and blue: auras, tricks and planeswalkers': `12 Plains
12 Island
4 Shieldwall Veteran
4 Tidepool Adept
4 Skyward Gryphon
4 Rimefrost Sprite
4 Hearthlight Priest
4 Archive Owl
3 Twofold Lesson
3 Pull of the Tide
2 Radiant Mantle
2 Shackles of Truce
1 Mirelle, Dawn Marshal
1 Orsolen, Tide Scholar`,
}

export default {
  name: 'Starter set (original cards, no pictures)',
  load: () => undefined,
  decks: { ...decks, ...commander },
}
