/**
 * Global English proper-noun pronunciation reference engine for KidZoro Creations.
 *
 * Rules:
 * - Never modifies approved narration text.
 * - Produces clean phonetic hints for Section D (Audio & Pronunciation) and TXT/ZIP exports.
 * - Flags unfamiliar capitalized names so creators can verify pronunciation before TTS/recording.
 */

export interface PronunciationEntry {
  term: string;
  guide: string;
  verified: boolean;
}

const PROPER_NOUN_GUIDE: Array<{ term: string; pattern: RegExp; guide: string }> = [
  // Death Note
  { term: 'Ryuk', pattern: /\bRyuk\b/i, guide: '"Ree-yook"' },
  { term: 'Light Yagami', pattern: /\bLight Yagami\b/i, guide: '"Light Yah-gah-mee"' },
  { term: 'Yagami', pattern: /\bYagami\b/i, guide: '"Yah-gah-mee"' },
  { term: 'Shinigami', pattern: /\bShinigami\b/i, guide: '"Shee-nee-gah-mee"' },
  { term: 'Misa Amane', pattern: /\bMisa Amane\b/i, guide: '"Mee-sah Ah-mah-neh"' },
  { term: 'Lawliet', pattern: /\bLawliet\b/i, guide: '"Lah-lee-et"' },
  { term: 'Rem', pattern: /\bRem\b/, guide: '"Rem"' },
  { term: 'Death Note', pattern: /\bDeath Note\b/i, guide: '"Deth Noht"' },
  // Naruto
  { term: 'Naruto', pattern: /\bNaruto\b/i, guide: '"Nah-roo-toh"' },
  { term: 'Sasuke', pattern: /\bSasuke\b/i, guide: '"Sah-skeh"' },
  { term: 'Uchiha', pattern: /\bUchiha\b/i, guide: '"Oo-chee-hah"' },
  { term: 'Kakashi', pattern: /\bKakashi\b/i, guide: '"Kah-kah-shee"' },
  { term: 'Itachi', pattern: /\bItachi\b/i, guide: '"Ee-tah-chee"' },
  { term: 'Sakura', pattern: /\bSakura\b/i, guide: '"Sah-koo-rah"' },
  { term: 'Jiraiya', pattern: /\bJiraiya\b/i, guide: '"Jee-rah-yah"' },
  { term: 'Hokage', pattern: /\bHokage\b/i, guide: '"Hoh-kah-geh"' },
  { term: 'Sharingan', pattern: /\bSharingan\b/i, guide: '"Shah-reen-gahn"' },
  { term: 'Kurama', pattern: /\bKurama\b/i, guide: '"Koo-rah-mah"' },
  { term: 'Akatsuki', pattern: /\bAkatsuki\b/i, guide: '"Ah-kaht-skee"' },
  // Demon Slayer
  { term: 'Demon Slayer', pattern: /\bDemon Slayer\b/i, guide: '"Dee-mun Slay-er"' },
  { term: 'Kimetsu no Yaiba', pattern: /\bKimetsu no Yaiba\b/i, guide: '"Kee-met-soo noh Yah-ee-bah"' },
  { term: 'Tanjiro', pattern: /\bTanjiro\b/i, guide: '"Tahn-jee-roh"' },
  { term: 'Nezuko', pattern: /\bNezuko\b/i, guide: '"Neh-zoo-koh"' },
  { term: 'Zenitsu', pattern: /\bZenitsu\b/i, guide: '"Zeh-neet-soo"' },
  { term: 'Inosuke', pattern: /\bInosuke\b/i, guide: '"Ee-noh-skeh"' },
  { term: 'Muzan', pattern: /\bMuzan\b/i, guide: '"Moo-zahn"' },
  { term: 'Hashira', pattern: /\bHashira\b/i, guide: '"Hah-shee-rah"' },
  { term: 'Rengoku', pattern: /\bRengoku\b/i, guide: '"Ren-goh-koo"' },
  // Jujutsu Kaisen / Attack on Titan / One Piece
  { term: 'Jujutsu Kaisen', pattern: /\bJujutsu Kaisen\b/i, guide: '"Joo-joot-soo Ky-sen"' },
  { term: 'Gojo', pattern: /\bGojo\b/i, guide: '"Goh-joh"' },
  { term: 'Sukuna', pattern: /\bSukuna\b/i, guide: '"Soo-koo-nah"' },
  { term: 'Attack on Titan', pattern: /\bAttack on Titan\b/i, guide: '"Ah-tak on Ty-tan"' },
  { term: 'Eren Yeager', pattern: /\bEren Yeager\b/i, guide: '"Eh-ren Yay-ger"' },
  { term: 'Mikasa', pattern: /\bMikasa\b/i, guide: '"Mee-kah-sah"' },
  { term: 'Levi', pattern: /\bLevi\b/, guide: '"Lee-vy"' },
  { term: 'Luffy', pattern: /\bLuffy\b/i, guide: '"Loo-fee"' },
  { term: 'Zoro', pattern: /\bZoro\b/i, guide: '"Zoh-roh"' },
  // Movies / Series / Sci-Fi
  { term: 'Avengers', pattern: /\bAvengers\b/i, guide: '"Uh-ven-jerz"' },
  { term: 'Thanos', pattern: /\bThanos\b/i, guide: '"THAH-nohs"' },
  { term: 'Tony Stark', pattern: /\bTony Stark\b/i, guide: '"Toh-nee Stark"' },
  { term: 'Iron Man', pattern: /\bIron Man\b/i, guide: '"Eye-ern Man"' },
  { term: 'Vibranium', pattern: /\bVibranium\b/i, guide: '"Vy-bray-nee-um"' },
  { term: 'Inception', pattern: /\bInception\b/i, guide: '"In-sep-shun"' },
  { term: 'Dom Cobb', pattern: /\bDom Cobb\b/i, guide: '"Dom Kob"' },
  { term: 'Christopher Nolan', pattern: /\bChristopher Nolan\b/i, guide: '"Kris-tuh-fer Noh-lan"' },
  { term: 'Stranger Things', pattern: /\bStranger Things\b/i, guide: '"Strayn-jer Thingz"' },
  { term: 'Hawkins', pattern: /\bHawkins\b/i, guide: '"Haw-kinz"' },
  { term: 'Demogorgon', pattern: /\bDemogorgon\b/i, guide: '"Dem-uh-gor-gun"' },
  { term: 'Vecna', pattern: /\bVecna\b/i, guide: '"Vek-nah"' },
  { term: 'Upside Down', pattern: /\bUpside Down\b/i, guide: '"Up-syde Down"' },
  // K-Drama
  { term: 'Vincenzo', pattern: /\bVincenzo\b/i, guide: '"Vin-chen-zoh"' },
  { term: 'Hyun Bin', pattern: /\bHyun Bin\b/i, guide: '"Hyun Bin"' },
  { term: 'Seoul', pattern: /\bSeoul\b/i, guide: '"Sohl"' },
  { term: 'Chaebol', pattern: /\bChaebol\b/i, guide: '"Chay-bol"' },
  { term: 'Oppa', pattern: /\bOppa\b/i, guide: '"Oh-pah"' },
  { term: 'Noona', pattern: /\bNoona\b/i, guide: '"Noo-nah"' },
  // Brand
  { term: 'KidZoro', pattern: /\bKidZoro\b/i, guide: '"Kid-Zoh-roh"' },
];

const COMMON_IGNORE_WORDS = new Set([
  'the', 'and', 'but', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
  'what', 'why', 'how', 'who', 'here', 'there', 'then', 'than', 'just', 'only', 'very',
  'also', 'even', 'over', 'back', 'down', 'more', 'most', 'some', 'such', 'like', 'look',
  'scene', 'story', 'movie', 'anime', 'series', 'drama', 'video', 'review', 'hero', 'villain',
  'host', 'left', 'right', 'screen', 'frame', 'camera', 'action', 'power', 'mind', 'game',
  'games', 'plot', 'twist', 'climax', 'style', 'world', 'city', 'night', 'sky', 'dark',
  'light', 'notebook', 'music', 'audio', 'voice', 'tamil', 'tanglish', 'english', 'indian',
  'korean', 'japanese', 'american', 'section', 'project', 'category', 'narration', 'ending',
  // Common Tanglish capitalized sentence starters
  'indha', 'andha', 'oru', 'enna', 'epdi', 'idhu', 'adhu', 'aana', 'anga', 'inga',
  'romba', 'namma', 'neenga', 'ungalukku', 'avan', 'aval', 'avanga', 'appo', 'ippo',
  'konjam', 'ella', 'ellam', 'mela', 'keela', 'kitta', 'kooda', 'paaru', 'paarunga',
  'so', 'now', 'yes', 'no', 'wait', 'okay', 'ok', 'hey', 'bro', 'friends', 'guys',
]);

/**
 * Extracts verified proper-noun pronunciations and flags unfamiliar capitalized terms
 * found in the project title + narration without modifying any approved script text.
 */
export function extractPronunciationEntries(
  narration: string,
  projectTitle = '',
  extraTerms: string[] = []
): PronunciationEntry[] {
  const combined = [projectTitle, narration, ...extraTerms].filter(Boolean).join(' ');
  if (!combined.trim()) return [];

  const found = new Map<string, PronunciationEntry>();

  // 1. Verified dictionary matches
  for (const item of PROPER_NOUN_GUIDE) {
    if (item.pattern.test(combined)) {
      found.set(item.term.toLowerCase(), {
        term: item.term,
        guide: item.guide,
        verified: true,
      });
    }
  }

  // 2. Detect unfamiliar capitalized multi-word names or mid-sentence capitalized proper nouns
  const candidateRe = /\b([A-Z][a-zA-Z]{2,}(?:\s+[A-Z][a-zA-Z]{2,})?)\b/g;
  const knownLower = new Set(Array.from(found.keys()));
  const knownTokens = new Set(
    Array.from(found.values()).flatMap((e) => e.term.toLowerCase().split(/\s+/))
  );

  // Use narration primarily for ambiguous flagging to avoid flagging generic category labels
  const scanSource = `${projectTitle}. ${narration}`;
  let match: RegExpExecArray | null;
  while ((match = candidateRe.exec(scanSource)) !== null) {
    const rawTerm = match[1].trim();
    const lower = rawTerm.toLowerCase();
    const tokens = lower.split(/\s+/);

    if (knownLower.has(lower)) continue;
    if (tokens.every((t) => COMMON_IGNORE_WORDS.has(t) || knownTokens.has(t))) continue;
    if (tokens.some((t) => t.length <= 2)) continue;

    // Skip single capitalized words that appear purely at sentence start unless title-like
    const startIdx = match.index;
    const prevChar = startIdx > 0 ? scanSource[startIdx - 1] : '';
    const before = scanSource.slice(Math.max(0, startIdx - 3), startIdx);
    const isSentenceStart = startIdx === 0 || /[.!?\n]/.test(before) || prevChar === '"';
    if (tokens.length === 1 && isSentenceStart) continue;

    if (!found.has(lower)) {
      found.set(lower, {
        term: rawTerm,
        guide: '[Verify pronunciation]',
        verified: false,
      });
    }
    if (found.size >= 8) break;
  }

  return Array.from(found.values());
}

/**
 * Formats pronunciation notes into a compact single line suitable for Section D.
 */
export function formatPronunciationInstructions(entries: PronunciationEntry[]): string {
  if (entries.length === 0) return '';
  const items = entries.map((e) => `${e.term} — ${e.guide}`);
  return `Pronunciation guide (do not alter approved narration): ${items.join('; ')}.`;
}
