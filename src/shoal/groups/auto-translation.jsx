// Shoal: the "Auto inline translation" setting for group posts, with Phanpy's own rules:
// only short posts, and only in a language you'd want translated.
import { useEffect, useState } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import { checkDifferentLanguage, detectLang } from '../../components/status';
import TranslationBlock from '../../components/translation-block';
import getHTMLText from '../../utils/getHTMLText';
import states from '../../utils/states';

const MAX_LENGTH = 140;

export default function AutoTranslation({ post, large }) {
  const {
    contentTranslation,
    contentTranslationAutoInline,
    contentTranslationHideLanguages,
  } = useSnapshot(states).settings;
  const text = `${post.title}\n\n${getHTMLText(post.body || '')}`.trim();
  const on =
    contentTranslation &&
    contentTranslationAutoInline &&
    !post.nsfw &&
    text.length <= MAX_LENGTH;
  const [language, setLanguage] = useState(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const found = await detectLang(text).catch(() => null);
      if (alive) setLanguage(found);
    }, 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [on, text]);
  if (
    !on ||
    !language ||
    !checkDifferentLanguage(language, contentTranslationHideLanguages)
  )
    return null;
  return (
    <TranslationBlock
      forceTranslate
      mini={!large}
      sourceLanguage={language}
      autoDetected
      text={text}
    />
  );
}
