import type { Lang } from "@shared/domain";

/**
 * Coffee and land words that speech recognition tends to get wrong. Correcting them after
 * transcription helps more than swapping models, and lets an English-speaking reviewer see
 * which topics a statement touched even when no translation exists.
 */
interface Term { en: string; am: string[]; om: string[] }
const TERMS: Term[] = [
  { en: "coffee", am: ["ቡና"], om: ["buna"] },
  { en: "washing station", am: ["ማጠቢያ", "ማጠቢያ ጣቢያ"], om: ["buufata dhiqannaa"] },
  { en: "wet mill", am: ["እሸት ቡና መፈልፈያ"], om: ["warshaa dhiqaa"] },
  { en: "cherry", am: ["እሸት", "እሸት ቡና"], om: ["buna diimaa"] },
  { en: "parchment", am: ["ገለባ", "ባለገለባ"], om: ["qola keessaa"] },
  { en: "natural (sun-dried)", am: ["ጀንፈል"], om: ["jenfela"] },
  { en: "shade", am: ["ጥላ"], om: ["gaaddisa"] },
  { en: "tree", am: ["ዛፍ", "ዛፎች"], om: ["muka", "mukkeen"] },
  { en: "forest", am: ["ደን", "ጫካ"], om: ["bosona"] },
  { en: "cut / cleared", am: ["ቆረጥን", "ተቆረጠ", "መቁረጥ", "ቆርጠን"], om: ["muruu", "muranne", "murame", "ciramuu"] },
  { en: "planted", am: ["ተከልን", "ተተከለ", "መትከል"], om: ["dhaabne", "dhaabame", "dhaabuu"] },
  { en: "land", am: ["መሬት"], om: ["lafa"] },
  { en: "land certificate", am: ["የመሬት ደብተር", "ማረጋገጫ"], om: ["ragaa lafaa", "waraqaa ragaa"] },
  { en: "kebele", am: ["ቀበሌ"], om: ["ganda"] },
  { en: "woreda", am: ["ወረዳ"], om: ["aanaa"] },
  { en: "quintal", am: ["ኩንታል"], om: ["kuntaala"] },
  { en: "hermetic bag", am: ["አየር የማያስገባ ከረጢት"], om: ["keeshaa qilleensa hin seensifne"] },
  { en: "inherited / parents", am: ["ውርስ", "አባቴ", "ከአባቴ"], om: ["dhaala", "abbaa", "abbaa koo"] },
  { en: "year", am: ["ዓመት", "ዓመታት"], om: ["waggaa", "waggoota"] },
  { en: "Sidama", am: ["ሲዳማ"], om: ["sidaamaa"] },
  { en: "Guji", am: ["ጉጂ"], om: ["gujii"] },
  { en: "Yirgacheffe", am: ["ይርጋጨፌ"], om: ["yirgaacaffee"] },
];

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

/** Ethiopic has several letters with one sound; ASR and typists mix them freely. */
const SAME_SOUND: Record<string, string> = { ሐ: "ሀ", ኀ: "ሀ", ሠ: "ሰ", ዐ: "አ", ፀ: "ጸ", ዓ: "አ", ኣ: "አ", ሃ: "ሀ", ኃ: "ሀ" };
const fold = (s: string) => s.toLowerCase().normalize("NFC").replace(/./gu, (c) => SAME_SOUND[c] ?? c);

export function applyLexicon(text: string, lang: Lang): { text: string; terms: string[]; corrections: number } {
  if (lang === "en") {
    const low = text.toLowerCase();
    return { text, terms: TERMS.filter((t) => t.en.split(/ \/ | \(/).some((w) => low.includes(w.replace(")", "")))).map((t) => t.en), corrections: 0 };
  }
  const words = TERMS.flatMap((t) => t[lang].filter((w) => !w.includes(" ")).map((w) => ({ w, f: fold(w) })));
  const exact = new Set(words.map((w) => w.f));
  let corrections = 0;
  const fixed = text.replace(/[\p{L}\p{M}']+/gu, (token) => {
    const f = fold(token);
    // Short words sit one letter away from unrelated words, so only longer ones are corrected.
    if (f.length < 5 || exact.has(f)) return token;
    const near = words.filter((w) => w.f.length >= 5 && Math.abs(w.f.length - f.length) <= 1 && distance(w.f, f) === 1);
    if (near.length !== 1) return token;
    corrections++;
    return near[0].w;
  });
  const f = ` ${fold(fixed).replace(/[^\p{L}\p{M}']+/gu, " ")} `;
  // Both languages add endings and (in Amharic) prefixes, so match inside words for longer terms.
  const has = (w: string) => { const x = fold(w); return x.length >= 4 || lang === "am" ? f.includes(x) : f.includes(` ${x} `); };
  return { text: fixed, terms: TERMS.filter((t) => t[lang].some(has)).map((t) => t.en), corrections };
}
