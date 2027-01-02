---
name: writing-guide
description: Write, restructure or check teaching text in this repository - a lesson of the book, a stage, a phase doc, a README, or their Chinese - so a reader grasps it on the first reading. One idea a lesson, each idea in one place, few new words, plain sentences. Use when drafting, reordering, shortening, translating or reviewing such text. Not for code or docstrings.
---

# Writing guide

Adapted from the [Writing Guide](https://github.com/zlab-princeton-internal/writing-guide) of the Zhuang Liu Lab at
Princeton University, by Zhuang Liu, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (read at commit
`09252b8`). That guide is about research papers. What is kept here is what also holds for teaching text, reworded; the
sections on a course and on Chinese are this project's own, with the obvious way first learned from Rahul Joshi's
[Build your own Claude Code](https://blog.crypticsaiyan.me/2026/12/29/Build-your-own-Claude-Code.html). Ids such as
G.1 are the source's.

When two rules disagree: what the person asked for comes first, then `AGENTS.md`, `DESIGN.md` and
`docs/learning-design.md`, then this guide.

## The rules that matter most

- **G.1 Write for the reader, not for yourself.** Every other rule serves this one: the reader should get the point
  with the least effort.
- **No new word unless the page cannot do without it.** Each one is something to decode at every use. Prefer the word
  an earlier lesson taught, and one name for one thing.
- **G.2 Say the point outright**, in two or three sentences, where the reader meets the page. Never leave it to be
  worked out.
- **G.3 Open on a conflict.** First what goes wrong without the idea, in the running example, so that something has to
  give. Then the idea, as the way out. A mechanism with no problem before it reads as a list of features.
- **G.4 Everything on the page supports its one point.** Move an interesting fact that serves another point to
  "Go deeper", or cut it.
- **G.5 Do not overclaim.** A smaller exact statement beats a larger loose one. Name the condition it holds under.

## A course

- **One lesson, one idea.** Say it in one sentence. If the sentence needs "and", there are two lessons in it.
- **One idea, one home.** Each idea is taught in one lesson. Every other page names it, links to it and moves on. Two
  lessons that explain the same thing are one lesson, or the line between them is drawn in the wrong place.
- **In order.** A page uses only words it defines itself or an earlier lesson on the same path defined. It brings in
  at most three.
- **Parts before patterns.** Teach each mechanism alone, then the arrangement that combines them. A lesson on an
  arrangement adds the arrangement and nothing else.
- **One thing changes at a time.** Keep the scenario, the picture and the names from the lesson before, and add one
  part. Basic Agent does this: Tools, then the Loop, each a box added to the same picture.
- **A stage answers one question.** Its first lines ask it. Its lessons differ along one line that the reader can name,
  such as what is being changed, or how one agent reaches another.
- **Show it fail** (S.6), and say what it does not do (S.7).
- **Try the obvious way first.** Where a reader would reach for something simpler, say so, try it, and name the case it
  breaks on; then the real way needs no defense. "Undo the agent's edit with `git restore`? It throws away what Ada had
  not committed, too." A heading can be the question the reader has by then, as in
  [An agent in one file](../../../docs/one-file-agent.md).

## Where a reader stops

The book's reader is a computer science student who writes Python, has taken operating systems and databases, and has never
built an agent ([the teaching design](../../../docs/learning-design.md) says it in full). Fresh readers went through every
lesson and said where they stopped. These came up most:

- **An agent word nobody explained**: harness, trajectory, held-out, or a name of the book's own. Explain it in the
  sentence that first uses it, or link the lesson that teaches it. Leave out what the reader's courses taught, such as
  what a process, a lock, an exit code or SQL is: a sentence spent there stands between them and the idea.
- **A picture that says what and not why.** A step's sentence names the part that changes as the picture does; a second
  short one says why it happened, or what follows from it, where a newcomer would not see the point.
- **Code with no words on it.** Say over the few lines that carry the idea what they do (`codeNotes`), so that reading
  only these sentences gives the mechanism. The rest of the code folds.
- **A name with no part in the story.** Say who Kim is, and what `_send` does, on each page that uses them.
- **A story that does not add up**: an amount, a file or an order that changes between the opening, the figure, the answer
  and the research case; an example nobody marked as made up; a model's claim told as a fact.
- **A limit left out.** Where a reader would take a control for more than it is, the page says what it does not cover.
- **A result in a paper's words.** Say what was compared and on what kind of task, answer the question in the title, and
  give at most three numbers, each with what it counts.

## Paragraphs and sentences

- S.1 One point a paragraph. Test: sum it up in one short sentence, without effort.
- S.4 No detail before its context. A flag, a file name or a limit waits until the reader knows what it belongs to.
- S.5 Give the core idea the most room. If a side case takes more lines than the idea, cut the side case.
- S.11 A title says what the section shows, as "A summary is sent in place of the oldest turns" does.
- L.1 Cut every word that carries no meaning: "X is a method that does Y" is "X does Y".
- L.2, L.6 No praise and no stock words: novel, powerful, seamless, delve, leverage, underscore.
- L.4 Mix long and short sentences. Start a new one instead of another "which", "that", "and" or "-ing".
- L.5 A claim about what people do or believe needs a source, or goes.
- L.9 Say an abbreviation in full where it first appears.
- F.1 to F.4 One spelling for one name. Hardly any dashes. Bold for the one phrase a skimming reader must not miss.
- F.6 No more digits than the point needs, except where a source prints them.

## In Chinese

- Write what a Chinese engineer would say to a colleague. Translate the meaning of a whole sentence, never word by word.
- Say what a thing is. "不是……而是……" and "不只……还……" make the reader hold a wrong idea first: keep one only where
  the wrong idea is a real mistake that readers make.
- Cut 进行, 对于, 的时候, 一个 and a second 的 where the sentence stands without them.
- One term has one translation in the whole book; code names, commands and quoted output stay as they are.
- Numbers, conditions and "may", "only" and "at least" survive the translation. Check them one by one.

## Checking a text

1. Read the page as it is built, from the top, as someone who has read only the lessons before it.
2. List the words on it that an earlier lesson did not define. More than three, or one that the page does not define
   either, is a fault of the structure: fix that before any sentence.
3. Write the one-sentence summary of each section. Two sections with the same summary, or one with none, go.
4. Ask for findings, not for a rewrite (LLM.1): place, rule, what stops the reader, the smallest fix. The writer
   decides which to take.
5. Use more than one fresh reader, each in a new session (LLM.4): every one finds something else.
