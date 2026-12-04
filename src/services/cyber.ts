import type { AiProvider } from './ai';

/**
 * Cyber Dial: one global intensity knob that pushes every prompt toward the cyberpunk look.
 * Implemented as an AiProvider decorator so every agent, the campaign and the chat get it for free.
 */
export type CyberLevel = 0 | 1 | 2 | 3;

export const CYBER_LEVELS: { level: CyberLevel; name: string; image: string; voice: string }[] = [
  { level: 0, name: 'Off', image: '', voice: '' },
  {
    level: 1,
    name: 'Neon accents',
    image: 'Subtle cyberpunk accents: thin neon cyan and magenta rim light, clean dark surfaces.',
    voice: 'Let a light techno-futurist edge into the voice.',
  },
  {
    level: 2,
    name: 'Night city',
    image: 'Cyberpunk night city mood: rain-slick reflections, neon cyan, magenta and gold signage glow, volumetric haze, cinematic contrast.',
    voice: 'Write with a confident cyberpunk edge: punchy, kinetic, high-tech, still clear and credible.',
  },
  {
    level: 3,
    name: 'Full chrome',
    image: 'Maximal cyberpunk: holographic chrome, glitch artefacts, scanlines, neon cyan magenta and gold, megastructure scale, synthwave grid horizon, ultra-detailed.',
    voice: 'Go full cyberpunk: bold, futuristic, neon-drenched language with hacker swagger, while every claim stays true.',
  },
];

export function cyberImagePrompt(prompt: string, level: CyberLevel): string {
  const add = CYBER_LEVELS[level]?.image;
  return add ? `${prompt} ${add}` : prompt;
}

export function cyberSystem(system: string, level: CyberLevel): string {
  const add = CYBER_LEVELS[level]?.voice;
  return add ? `${system}\n\nStyle directive (Cyber Dial ${level}): ${add}` : system;
}

export function withCyberDial(ai: AiProvider, level: CyberLevel): AiProvider {
  if (!level) return ai;
  return {
    generateJson: (args) => ai.generateJson({ ...args, system: cyberSystem(args.system, level) }),
    chat: (args) => ai.chat({ ...args, system: cyberSystem(args.system, level) }),
    generateImage: (args) => ai.generateImage({ ...args, prompt: cyberImagePrompt(args.prompt, level) }),
    editImage: (args) => ai.editImage({ ...args, prompt: cyberImagePrompt(args.prompt, level) }),
  };
}
