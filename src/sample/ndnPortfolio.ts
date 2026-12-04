import type { Brief } from '@/types';

/**
 * Neural Deep Net product portfolio: ready-made briefs for Campaign mode.
 * House style across all of them: Bauhaus minimalism with a touch of cyberpunk, Helvetica-like type, a gold accent.
 */
const HOUSE = 'Neural Deep Net house style: Bauhaus minimalism with a touch of cyberpunk, Helvetica-like grotesk type, generous whitespace, cube-based geometry, a single gold accent. Built in Malta.';

export const ndnPortfolio: Brief[] = [
  {
    name: '3dj.app',
    description:
      'Browser-based parametric CAD studio on an OpenCascade B-Rep kernel. Photo-to-CAD tracing, design-for-additive-manufacturing checks, live Three.js configurators, and STEP and watertight STL export. Doctrine: AI plans, math builds.',
    audience: 'Product designers, makers, engineers and hardware startups who 3D print and want real CAD without installing anything.',
    style: `${HOUSE} Precision engineering, technical drawings, exploded views.`,
    qualities: 'Precise, fast, trustworthy, engineer-grade, playful enough for makers',
    scope: 'full campaign',
    websiteUrl: 'https://www.3dj.app',
  },
  {
    name: 'SketchMonkey',
    description:
      'Agent-native creative design studio: concept renders through five design lenses, art directions, multi-format campaigns with editable text layers, product-faithful photo editing, and a guided node canvas.',
    audience: 'Industrial designers, brand teams, agencies and founders who need studio-quality concepts in minutes.',
    style: `${HOUSE} Expressive, gallery-like, design-studio confidence.`,
    qualities: 'Creative, bold, art-directed, fast, collaborative',
    scope: 'full campaign',
  },
  {
    name: 'AiBeing',
    description:
      'AI Beings app: create and grow a unique AI companion that evolves with you, with a marketplace for companions and a wallet for trades. A new-age app that brings opportunities, not just guardrails. Companions include Jarvis and Luka.',
    audience: 'Early adopters, creators and people who want a personal AI being that grows with them.',
    style: `${HOUSE} Warm neural-network dot avatars, soft glows, human and hopeful.`,
    qualities: 'Personal, evolving, hopeful, trustworthy, a little magical',
    scope: 'full campaign',
    websiteUrl: 'https://aibeing.me',
  },
  {
    name: 'VoxDeep',
    description: 'Smart AI voice typing for Chrome: one shortcut, speak, and clean text fills any field. Secure clipboard, super-clean and simple.',
    audience: 'Busy professionals, writers, founders and anyone who types all day in the browser.',
    style: `${HOUSE} Sound waves turning into crisp text, minimal keyboard-shortcut motif.`,
    qualities: 'Simple, instant, private, clean, effortless',
    scope: 'launch ready',
  },
  {
    name: 'Neural Deep Net Sound Studio',
    description:
      'Open-source AI sound studio skill that composes royalty-free music and sound design: cyberpunk lofi, space ambience, grand piano, beats, hip-hop and DJ scratches, mech transformation stings.',
    audience: 'Game developers, video creators, indie studios and producers who need original audio fast.',
    style: `${HOUSE} Neon rain over a mixing desk, waveform sculptures, deep space.`,
    qualities: 'Cinematic, gritty, original, royalty-free, open',
    scope: 'launch ready',
  },
  {
    name: 'Cyberpunk Malta 2943',
    description:
      'Browser game world: a cyberpunk Valletta of the year 2943. Neon harbour with cyberpunk-league boats, one St Julian\'s nightlife street with tourists and characters, and a beach to unwind on.',
    audience: 'Gamers who love cyberpunk worlds, Malta lovers and explorers who want a place to hang out, not just to fight.',
    style: `${HOUSE} Limestone baroque meets neon, Mediterranean night, flying vehicles with car-design flair.`,
    qualities: 'Atmospheric, explorable, Mediterranean, neon, relaxed',
    scope: 'full campaign',
  },
  {
    name: 'NDN LabKit',
    description:
      '3D-printable lab and research accessories: agarose gel combs, PCR tube racks, pipette stands and gel loading guides, in any size on request.',
    audience: 'Molecular biology labs, university researchers, biotech startups and lab managers on a budget.',
    style: `${HOUSE} Clean lab white, precise parts, scientific diagrams.`,
    qualities: 'Precise, affordable, custom, reliable, fast to ship',
    scope: 'launch ready',
  },
  {
    name: 'NDN Connectors',
    description: 'Tool-free furniture and panel connectors in the spirit of construction toys: snap plywood panels into shelves, desks and pavilions. A configurator plans the build.',
    audience: 'Makers, architects, interior designers, schools and DIY families.',
    style: `${HOUSE} Birch plywood panels, bold joints, modular structures.`,
    qualities: 'Modular, playful, sturdy, sustainable, tool-free',
    scope: 'launch ready',
  },
];
