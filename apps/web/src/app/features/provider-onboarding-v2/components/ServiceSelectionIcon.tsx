import {
  Droplets,
  Hammer,
  Paintbrush,
  PaintRoller,
  Snowflake,
  Sparkles,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

// The catalogue supports both legacy Lucide names and the launch emoji set.
// Unknown names must never become visible text inside the bounded icon slot.
const NAMED_ICONS = new Map<string, LucideIcon>([
  ['wrench', Wrench],
  ['paintbrush', Paintbrush],
  ['paint-roller', PaintRoller],
  ['zap', Zap],
  ['hammer', Hammer],
  ['droplets', Droplets],
  ['sparkles', Sparkles],
  ['snowflake', Snowflake],
]);

// One pictograph, optionally with its presentation or skin-tone modifier.
// A ZWJ does not prove that a font supports a single ligature, so arbitrary
// joined sequences, multiple symbols and labels all use the bounded SVG.
const EMOJI = /^\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?$/u;
const CATALOGUE_GLYPHS = new Set(['▣']);

export function ServiceSelectionIcon({ icon }: { icon?: string }) {
  const value = icon?.trim() ?? '';
  const NamedIcon = NAMED_ICONS.get(value.toLowerCase());
  if (NamedIcon) return <NamedIcon size={24} strokeWidth={1.8} aria-hidden="true" />;
  if (value.length <= 32 && (EMOJI.test(value) || CATALOGUE_GLYPHS.has(value))) {
    return <span aria-hidden="true">{value}</span>;
  }
  return <Wrench size={24} strokeWidth={1.8} aria-hidden="true" />;
}
