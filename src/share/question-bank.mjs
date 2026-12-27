import "../../public/questions.js";

const bank = globalThis.SoulprintQuestions;
if (!bank || !Array.isArray(bank.CHAPTERS)) {
  throw new Error("SOULPRINT question bank failed to load");
}

export const QUESTION_BANK_VERSION = bank.VERSION;
export const QUESTION_CHAPTERS = bank.CHAPTERS;

export function getSurveyChapters(mode) {
  if (mode !== "quick" && mode !== "deep") return [];
  const deep = mode === "deep";
  return QUESTION_CHAPTERS.map((chapter) => ({
    id: chapter.id,
    no: chapter.no,
    title: chapter.title,
    kicker: chapter.kicker,
    subtitle: chapter.subtitle,
    questions: chapter.questions.filter((question) => deep || question.depth === 1),
  }));
}

export function getSurveyQuestions(mode) {
  return getSurveyChapters(mode).flatMap((chapter) => chapter.questions);
}

export function countSurveyAnswers(mode, answers) {
  const values = answers && typeof answers === "object" ? answers : {};
  return getSurveyQuestions(mode).filter((question) => {
    const value = values[question.id];
    if (question.type === "scale") return Number.isInteger(value) && value >= 1 && value <= 5;
    if (question.type === "multi") return Array.isArray(value) && value.length > 0;
    return typeof value === "string" && value.trim().length > 0;
  }).length;
}
