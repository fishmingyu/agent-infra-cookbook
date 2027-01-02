import { plain } from "../book/learn/text.mjs";

// What a step's caption keeps to in every figure: a sentence, and where the step needs its reason a second one, of 110
// characters together, one line on a desktop and three on a phone.
export const CAPTION_MOST = 110;
export const captionFits = (caption) => /^[A-Z0-9a-z`].*[.”]$/.test(caption) && plain(caption).length <= CAPTION_MOST
  && (plain(caption).match(/[.!?”] (?=[A-Z`])/g) ?? []).length <= 1;
