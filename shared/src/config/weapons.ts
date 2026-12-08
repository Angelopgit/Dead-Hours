export type WeaponSlot = 'primary' | 'secondary' | 'melee';
export type WeaponId = 'ar' | 'smg' | 'shotgun' | 'marksman' | 'pistol' | 'machete' | 'lmg' | 'battle' | 'sniper'
  | 'katana' | 'bat' | 'crowbar' | 'wrench' | 'hockey' | 'rpg' | 'wraith' | 'katanas' | 'akimbo'
  | 'at4' | 'mgl' | 'm2';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  model: string;
  slot: WeaponSlot;
  description: string;
  damage: number;
  pellets: number;
  /** Rounds per minute. */
  fireRate: number;
  magazine: number;
  startReserve: number;
  reloadTime: number;
  /** Degrees of spread when hip firing / aiming. */
  hipSpread: number;
  aimSpread: number;
  recoil: number;
  range: number;
  auto: boolean;
  /** HUD fire mode label. */
  mode: 'AUTO' | 'SEMI' | 'PUMP' | 'MELEE' | 'DUAL';
  /** Zombies hear the shot within this many meters. */
  noise: number;
  /** Seconds to draw the weapon. */
  draw: number;
  /** Zombies a round can pass through (each costs damage). */
  penetration: number;
  /** Shells loaded one at a time (shotgun): reloadTime is the time for a full tube. */
  perShell?: boolean;
  /** Carry limit for reserve ammunition. */
  maxReserve: number;
  /** Magazines an ammunition crate hands out (default COMBAT.crateMagsPrimary). */
  crateMags?: number;
  /** Only found in supply drops: never on the loadout screen or a weapon table. */
  exclusive?: boolean;
  /** Fires a rocket: it goes off where it hits (a grenade's blast, see BLAST), after `damage` to whatever it struck. */
  explosive?: boolean;
  /** The blast's size against a frag grenade's (radius and damage), for rockets and launched grenades (default 1). */
  blast?: number;
  /**
   * Lobs a grenade instead of firing a round: it leaves the muzzle at `speed` m/s, `lift` radians
   * above the crosshair, falls like a thrown one and goes off on whatever it hits first.
   */
  launch?: { speed: number; lift: number };
  /** Fixed to a vehicle (a Humvee's turret gun): worked by whoever mans it, never carried. */
  mounted?: boolean;
  /** How the model is held: two-handed long gun, pistol, a pistol in each hand, or blade. */
  hold: 'rifle' | 'pistol' | 'akimbo' | 'melee';
  /** 0..1 summary bars for the loadout screen. */
  stats: { damage: number; fireRate: number; handling: number; range: number };
}

/** A found melee weapon's entry (the swing itself is tuned in MELEE, config/melee.ts). */
function found(id: WeaponId, name: string, description: string, stats: WeaponDef['stats']): WeaponDef {
  return {
    id, name, model: name.toUpperCase(), slot: 'melee', description,
    damage: 0, pellets: 1, fireRate: 0, magazine: 0, startReserve: 0, reloadTime: 0,
    hipSpread: 0, aimSpread: 0, recoil: 0, range: 0, auto: false,
    mode: 'MELEE', noise: 0, draw: 0.3, penetration: 0, maxReserve: 0, hold: 'melee', stats,
  };
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  ar: {
    id: 'ar', name: 'Assault Rifle', model: 'M4A1', slot: 'primary',
    description: 'Balanced damage, medium recoil, moderate ammunition.',
    damage: 30, pellets: 1, fireRate: 700, magazine: 30, startReserve: 150, reloadTime: 2.3,
    hipSpread: 3.2, aimSpread: 0.6, recoil: 0.55, range: 120, auto: true,
    mode: 'AUTO', noise: 70, draw: 0.55, penetration: 0, maxReserve: 240, hold: 'rifle',
    stats: { damage: 0.6, fireRate: 0.7, handling: 0.6, range: 0.7 },
  },
  smg: {
    id: 'smg', name: 'Submachine Gun', model: 'MP5', slot: 'primary',
    description: 'High fire rate, low damage, excellent close-range handling.',
    damage: 19, pellets: 1, fireRate: 900, magazine: 32, startReserve: 192, reloadTime: 1.9,
    hipSpread: 2.6, aimSpread: 1.0, recoil: 0.35, range: 60, auto: true,
    mode: 'AUTO', noise: 55, draw: 0.45, penetration: 0, maxReserve: 288, hold: 'rifle',
    stats: { damage: 0.35, fireRate: 0.95, handling: 0.9, range: 0.4 },
  },
  shotgun: {
    id: 'shotgun', name: 'Shotgun', model: 'M870', slot: 'primary',
    description: 'Devastating close-range damage, slow reload, limited ammunition.',
    damage: 16, pellets: 9, fireRate: 75, magazine: 6, startReserve: 30, reloadTime: 3.6,
    hipSpread: 6.5, aimSpread: 4.5, recoil: 1.4, range: 25, auto: false,
    mode: 'PUMP', noise: 75, draw: 0.6, penetration: 0, perShell: true, maxReserve: 48, hold: 'rifle',
    stats: { damage: 0.95, fireRate: 0.2, handling: 0.5, range: 0.2 },
  },
  marksman: {
    id: 'marksman', name: 'Marksman Rifle', model: 'MK14 EBR', slot: 'primary',
    description: 'High precision and damage with a slow rate of fire.',
    damage: 85, pellets: 1, fireRate: 150, magazine: 10, startReserve: 50, reloadTime: 2.8,
    hipSpread: 4.5, aimSpread: 0.15, recoil: 1.1, range: 200, auto: false,
    mode: 'SEMI', noise: 85, draw: 0.65, penetration: 1, maxReserve: 80, hold: 'rifle',
    stats: { damage: 0.85, fireRate: 0.3, handling: 0.35, range: 1 },
  },
  pistol: {
    id: 'pistol', name: 'Pistol', model: 'M17', slot: 'secondary',
    description: 'Reliable sidearm for when the primary runs dry.',
    damage: 24, pellets: 1, fireRate: 360, magazine: 15, startReserve: 60, reloadTime: 1.5,
    hipSpread: 2.2, aimSpread: 0.8, recoil: 0.5, range: 50, auto: false,
    mode: 'SEMI', noise: 50, draw: 0.35, penetration: 0, maxReserve: 105, hold: 'pistol',
    stats: { damage: 0.4, fireRate: 0.5, handling: 0.85, range: 0.45 },
  },
  // Two M17s, one in each hand. One trigger pull fires the next gun in turn (right, left, right...),
  // so the pair puts rounds out faster than one (600 a minute against 360); the magazine is both guns' rounds together.
  akimbo: {
    id: 'akimbo', name: 'Akimbo Pistols', model: 'AKIMBO M17', slot: 'secondary',
    description: 'An M17 in each hand, fired in turn: twice the rounds at a faster rate, looser groups and a slower two-gun reload.',
    damage: 24, pellets: 1, fireRate: 600, magazine: 30, startReserve: 90, reloadTime: 2.4,
    hipSpread: 3.0, aimSpread: 1.15, recoil: 0.42, range: 45, auto: false,
    mode: 'DUAL', noise: 52, draw: 0.55, penetration: 0, maxReserve: 150, hold: 'akimbo',
    stats: { damage: 0.4, fireRate: 0.8, handling: 0.6, range: 0.4 },
  },
  machete: {
    id: 'machete', name: 'Machete', model: 'MACHETE', slot: 'melee',
    description: 'Silent. Never runs out of ammunition.',
    damage: 55, pellets: 1, fireRate: 80, magazine: 0, startReserve: 0, reloadTime: 0,
    hipSpread: 0, aimSpread: 0, recoil: 0, range: 2, auto: false,
    mode: 'MELEE', noise: 5, draw: 0.3, penetration: 0, maxReserve: 0, hold: 'melee',
    stats: { damage: 0.6, fireRate: 0.25, handling: 0.7, range: 0.05 },
  },
  // Supply drop exclusives: rare finds that outclass the loadout guns at a price in handling.
  lmg: {
    id: 'lmg', name: 'Light Machine Gun', model: 'M249 SAW', slot: 'primary', exclusive: true,
    description: 'A 100-round belt of 5.56 mm. Holds a street on its own, slow to reload and to raise.',
    damage: 31, pellets: 1, fireRate: 800, magazine: 100, startReserve: 200, reloadTime: 5.4,
    hipSpread: 4.4, aimSpread: 0.95, recoil: 0.6, range: 115, auto: true,
    mode: 'AUTO', noise: 80, draw: 0.95, penetration: 0, maxReserve: 400, crateMags: 1, hold: 'rifle',
    stats: { damage: 0.6, fireRate: 0.85, handling: 0.2, range: 0.7 },
  },
  battle: {
    id: 'battle', name: 'Battle Rifle', model: 'SCAR-H', slot: 'primary', exclusive: true,
    description: 'Full-auto 7.62 mm: drops most of the dead in two rounds and punches through.',
    damage: 50, pellets: 1, fireRate: 600, magazine: 20, startReserve: 100, reloadTime: 2.5,
    hipSpread: 3.4, aimSpread: 0.45, recoil: 0.85, range: 150, auto: true,
    mode: 'AUTO', noise: 78, draw: 0.6, penetration: 1, maxReserve: 180, hold: 'rifle',
    stats: { damage: 0.75, fireRate: 0.65, handling: 0.5, range: 0.85 },
  },
  sniper: {
    id: 'sniper', name: '.50 Cal Sniper', model: 'M107 .50 CAL', slot: 'primary', exclusive: true,
    description: 'Very rare. One .50 BMG round goes through a line of the dead; a head shot drops a brute.',
    damage: 270, pellets: 1, fireRate: 55, magazine: 10, startReserve: 30, reloadTime: 3.8,
    hipSpread: 7.5, aimSpread: 0.05, recoil: 2.2, range: 320, auto: false,
    mode: 'SEMI', noise: 120, draw: 1.0, penetration: 4, maxReserve: 50, hold: 'rifle',
    stats: { damage: 1, fireRate: 0.12, handling: 0.15, range: 1 },
  },
  rpg: {
    id: 'rpg', name: 'Rocket Launcher', model: 'RPG-7', slot: 'primary', exclusive: true, explosive: true,
    description: 'One rocket at a time. It bursts where it hits like a grenade: keep it away from your own feet.',
    damage: 150, pellets: 1, fireRate: 30, magazine: 1, startReserve: 4, reloadTime: 3.4,
    hipSpread: 2.6, aimSpread: 0.35, recoil: 1.6, range: 160, auto: false,
    mode: 'SEMI', noise: 110, draw: 1.1, penetration: 0, maxReserve: 6, crateMags: 1, hold: 'rifle',
    stats: { damage: 1, fireRate: 0.05, handling: 0.15, range: 0.8 },
  },
  // A one-off custom build: suppressed, bolt-action, in .338 Lapua.
  wraith: {
    id: 'wraith', name: 'Custom Sniper', model: 'LR-338', slot: 'primary', exclusive: true,
    description: 'Custom suppressed bolt-action .338. Quiet enough that the dead barely turn; one round, one kill.',
    damage: 190, pellets: 1, fireRate: 48, magazine: 5, startReserve: 25, reloadTime: 3.1,
    hipSpread: 6.5, aimSpread: 0.04, recoil: 1.5, range: 300, auto: false,
    mode: 'SEMI', noise: 30, draw: 0.85, penetration: 2, maxReserve: 40, hold: 'rifle',
    stats: { damage: 0.9, fireRate: 0.1, handling: 0.3, range: 1 },
  },
  // Camp Tolliver's armory (map/base.ts): what the Guard left on the racks.
  at4: {
    id: 'at4', name: 'Anti-Tank Rocket', model: 'AT4', slot: 'primary', exclusive: true, explosive: true, blast: 1.35,
    description: 'An 84 mm rocket in a throwaway tube. Opens a wall or empties a street; each spare is another tube on your back.',
    damage: 260, pellets: 1, fireRate: 30, magazine: 1, startReserve: 2, reloadTime: 2.9,
    hipSpread: 2.2, aimSpread: 0.25, recoil: 1.8, range: 220, auto: false,
    mode: 'SEMI', noise: 125, draw: 1.15, penetration: 0, maxReserve: 3, crateMags: 1, hold: 'rifle',
    stats: { damage: 1, fireRate: 0.04, handling: 0.15, range: 0.9 },
  },
  mgl: {
    id: 'mgl', name: 'Grenade Launcher', model: 'M32A1 MGL', slot: 'primary', exclusive: true, blast: 0.75,
    launch: { speed: 46, lift: 0.045 },
    description: 'Six 40 mm grenades in a cylinder, lobbed as fast as you can pull. They go off on what they hit: aim past your own feet.',
    damage: 0, pellets: 1, fireRate: 150, magazine: 6, startReserve: 12, reloadTime: 5.4,
    hipSpread: 1.6, aimSpread: 0.5, recoil: 1.2, range: 150, auto: false,
    mode: 'SEMI', noise: 70, draw: 0.9, penetration: 0, perShell: true, maxReserve: 18, crateMags: 0.5, hold: 'rifle',
    stats: { damage: 0.95, fireRate: 0.35, handling: 0.3, range: 0.6 },
  },
  // The Humvee's turret gun (config/vehicles.ts): its belt stays with the truck.
  m2: {
    id: 'm2', name: 'Heavy Machine Gun', model: 'M2 .50 CAL', slot: 'primary', exclusive: true, mounted: true,
    description: 'Ma Deuce on the Humvee\u2019s ring. A hundred rounds of .50 to the can; it goes through anything that walks, and everything hears it.',
    damage: 95, pellets: 1, fireRate: 500, magazine: 100, startReserve: 200, reloadTime: 6.2,
    hipSpread: 1.5, aimSpread: 0.6, recoil: 0.5, range: 280, auto: true,
    mode: 'AUTO', noise: 125, draw: 0.6, penetration: 3, maxReserve: 200, hold: 'rifle',
    stats: { damage: 0.95, fireRate: 0.6, handling: 0.1, range: 1 },
  },
  katana: found('katana', 'Katana', 'Long, razor sharp. Takes limbs off clean and cuts through a crowd.', { damage: 0.85, fireRate: 0.3, handling: 0.75, range: 0.1 }),
  bat: found('bat', 'Baseball Bat', 'Slow, heavy two-handed swing that knocks a crowd back.', { damage: 0.6, fireRate: 0.2, handling: 0.5, range: 0.09 }),
  crowbar: found('crowbar', 'Crowbar', 'Cast iron. Caves skulls in.', { damage: 0.7, fireRate: 0.25, handling: 0.6, range: 0.07 }),
  wrench: found('wrench', 'Pipe Wrench', 'Short and quick, devastating to the head.', { damage: 0.55, fireRate: 0.35, handling: 0.8, range: 0.05 }),
  hockey: found('hockey', 'Hockey Stick', 'Longest reach: sweeps the dead off their feet.', { damage: 0.45, fireRate: 0.3, handling: 0.7, range: 0.12 }),
  katanas: found('katanas', 'Dual Katanas', 'A blade in each hand, cutting in turn: fast, wide and merciless.', { damage: 0.8, fireRate: 0.5, handling: 0.8, range: 0.1 }),
};


export const PRIMARY_WEAPONS: WeaponId[] = ['ar', 'smg', 'shotgun', 'marksman'];
/** Sidearms: one is carried (picked in the armory). */
export const SECONDARY_WEAPONS: WeaponId[] = ['pistol', 'akimbo'];
/** Primaries that only come out of supply drops. */
export const EXCLUSIVE_WEAPONS: WeaponId[] = ['lmg', 'battle', 'sniper', 'rpg', 'wraith'];

/** What stands on the racks of Camp Tolliver's armory: the heavy weapons, there for the taking every night. */
export const ARMORY_WEAPONS: WeaponId[] = ['at4', 'lmg', 'sniper', 'mgl'];

/** Handguns (one or a pair): the M17's sights, optics and fittings. */
export const isHandgun = (id: WeaponId): boolean => WEAPONS[id]?.hold === 'pistol' || WEAPONS[id]?.hold === 'akimbo';

/** Hit zones on a zombie and their damage multipliers. */
export type HitZone = 'head' | 'torso' | 'armL' | 'armR' | 'legL' | 'legR';

export const ZONE_MULTIPLIER: Record<HitZone, number> = {
  head: 2.5, torso: 1, armL: 0.6, armR: 0.6, legL: 0.7, legR: 0.7,
};

/** Combat tuning shared by the client and the server. */
export const COMBAT = {
  /** Seconds to blend into aim (spread follows this, not the camera). */
  aimTime: 0.22,
  /** Damage stays full to this fraction of range, then falls to `falloffMin` at full range. */
  falloffStart: 0.5,
  falloffMin: 0.5,
  /** Bullets travel this multiple of range, at a quarter damage past range. */
  maxRangeFactor: 1.6,
  /** Fire is refused if the claimed origin is farther than this from the shooter's eye. */
  maxOriginOffset: 4.6,
  meleeWindup: 0.16,
  meleeDuration: 0.55,
  meleeArc: 1.25,
  meleeKnockback: 2.2,
  bandageTime: 2.6,
  bandageHeal: 40,
  maxBandages: 3,
  startBandages: 2,
  /** Ammunition crate: rounds handed out per use, as magazines. */
  crateMagsPrimary: 2,
  crateMagsSecondary: 1,
  crateUses: 2,
  /** First aid boxes hold this many bandages. */
  aidBoxBandages: 2,
  interactRange: 1.8,
} as const;
