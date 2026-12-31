/**
 * Lightweight "outrage / hostility" estimator.
 *
 * Research (Brady et al. 2017, PNAS; Rathje et al. 2021, PNAS; Milli et al.
 * 2025, PNAS Nexus) shows that moral-emotional and out-group-hostile language
 * is what engagement-optimised feeds amplify most, and that users report
 * feeling worse after seeing it. We can't run a classifier in the browser
 * cheaply, so this is a transparent lexicon + style heuristic. It is a *weak*
 * signal on purpose: the default weight only nudges such posts down, it never
 * hides them. Users can turn it up ("Calm" preset) or off.
 */
import { escapeRegExp } from './util.ts';

// Stems: matched at word starts, so "disgust" matches "disgusting"/"disgusted".
const EN = [
  'outrage',
  'disgust',
  'disgrace',
  'shameful',
  'shame on',
  'evil',
  'vile',
  'despicable',
  'pathetic',
  'idiot',
  'moron',
  'stupid',
  'dumbass',
  'traitor',
  'treason',
  'liar',
  'lying',
  'corrupt',
  'scum',
  'fascis',
  'nazi',
  'destroy',
  'hate',
  'hateful',
  'furious',
  'enrag',
  'sickening',
  'horrif',
  'appalling',
  'unhinged',
  'lunatic',
  'clown',
  'grifter',
  'garbage',
  'trash',
  'rage',
  'insane',
  'deranged',
  'betray',
  'hypocrit',
  'censor',
  'propaganda',
  'wtf',
  'f*ck',
  'fuck',
  'shit',
  'bullshit',
  'hell is wrong',
  'how dare',
];
const DE = [
  'empör',
  'ekelhaft',
  'widerlich',
  'schande',
  'schäm',
  'verräter',
  'lügner',
  'lügen',
  'korrupt',
  'idiot',
  'vollidiot',
  'dummkopf',
  'faschis',
  'nazi',
  'hetz',
  'hass',
  'wütend',
  'wut',
  'skandal',
  'unverschämt',
  'abschaum',
  'heuchl',
  'zensur',
  'propaganda',
  'unfassbar',
  'wahnsinn',
  'scheiß',
  'kotz',
];

const STEMS = [...new Set([...EN, ...DE])];
const RE = new RegExp(
  `(^|[^\\p{L}])(${STEMS.map(escapeRegExp).join('|')})`,
  'giu',
);

/** Returns an outrage estimate in [0, 1] for plain text. */
export function outrageScore(text: string): number {
  if (!text) return 0;
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const hits = (text.match(RE) || []).length;

  // Shouting: share of long ALL-CAPS words.
  const longWords = words.filter(
    (w) => w.replace(/[^\p{L}]/gu, '').length >= 4,
  );
  const caps = longWords.filter((w) => {
    const letters = w.replace(/[^\p{L}]/gu, '');
    return (
      letters === letters.toUpperCase() && letters !== letters.toLowerCase()
    );
  }).length;
  const capsRatio = longWords.length >= 4 ? caps / longWords.length : 0;
  const bangs = (text.match(/[!?]{2,}/g) || []).length;

  // Density matters more than raw count (long essays naturally contain a hit or two).
  const density = hits / Math.sqrt(words.length);
  const raw = 0.9 * density + 1.2 * Math.max(0, capsRatio - 0.3) + 0.15 * bangs;
  return Math.min(1, raw);
}
