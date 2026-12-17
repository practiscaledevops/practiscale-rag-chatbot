import { describe, expect, it } from "vitest";
import { fitChatContext } from "@/lib/chat-history-context";
import { fitMessagesForBrain, type BrainMessage } from "@/lib/brain";

const citation = "8cd8e503-34f1-4da0-a105-536d76336c2b";
const at = "2026-10-29T12:00:00.000Z";
const turn = (content: string): BrainMessage => ({ role: "user", content, createdAt: at });
const answer = (content: string): BrainMessage => ({ role: "assistant", content, createdAt: at });
const filler = Array.from({ length: 36 }, (_, i) => [
  turn("Review the draft paragraph " + i + "."),
  answer("This is the discussion of the draft paragraph. ".repeat(25)),
]).flat();

describe("compact chat requests", () => {
  it("retains the exact first user brief for an explicit follow-up beyond the model window",()=>{
    const first=turn('Use the project title "Willow" for home care training.');
    const edit=turn("Rewrite the hook of script 2. Keep the label from my first message.");
    const prior=[first,answer("A draft"),...filler];
    expect(fitChatContext([...prior,edit]).earlierContext?.firstUserBrief).toBe(first.content);
    expect(fitChatContext([...prior,turn("Rewrite script 2.")]).earlierContext?.firstUserBrief).toBeUndefined();
    expect(fitChatContext([answer("Unrelated title"),edit]).earlierContext?.firstUserBrief).toBeUndefined();
    expect(fitChatContext([turn("x".repeat(4001)),edit]).earlierContext?.firstUserBrief).toBeUndefined();
    expect(fitChatContext([edit]).earlierContext?.firstUserBrief).toBeUndefined();
  });
  it.each(["give me 10 youtube video scripts of 5 5 minutes", "give me ht", "Top 3 in plain English"])(
    "keeps the original call selection past the twelve-turn window for %s", latest => {
      const first = turn("concerns, and pain points of the clients, from home care niche, Last 10 calls.");
      const transcript = [first, answer("Invented assistant scope"),
        turn("give me ht"), answer("HT"), turn("A consolidated list of client concerns and pain points"), answer("List"),
        turn("Make it shorter. Top 3 only, in plain English, under 65 words."), answer("Summary"),
        turn("Make it shorter. Top 3 only, in plain English, under 65 words."), answer("Summary"),
        turn("Select the latest 10 calls again"), answer("Selected"), turn(latest)];
      const packed = fitChatContext(transcript);
      expect(packed.messages).toHaveLength(11);
      expect(packed.messages[0].content).toBe("give me ht");
      expect(packed.earlierContext?.userTurns).toEqual([{content:first.content,createdAt:at}]);
    }
  );

  it("preserves intervening topic boundaries without sending long old messages into the selection planner", () => {
    const first = turn("Analyze my latest 10 HT calls for pain points");
    const packed = fitChatContext([first, answer("Summary"), turn("Another topic ".repeat(100)), answer("Draft"),
      ...filler, turn("Write 10 scripts")]);
    expect(packed.earlierContext?.userTurns?.slice(0, 2)).toEqual([
      {content:first.content,createdAt:at},{content:"",createdAt:at}
    ]);
  });

  it("shrinks the model history and keeps source IDs attached to earlier matching quotes", () => {
    const policy = "Send the appointment reminder 2 hours before it starts. [" + citation + "]";
    const transcript = [turn("What is the appointment reminder policy?"), answer(policy), ...filler,
      turn("What did we say earlier about the appointment reminder?")];
    const packed = fitChatContext(transcript);
    expect(packed.messages.length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(fitMessagesForBrain(transcript)).length / 2);
    expect(packed.earlierContext?.excerpts).toContainEqual({ role: "assistant", content: policy, createdAt: at });
    expect(transcript[1].content).toBe(policy);
  });

  it("finds the user's earlier reference across a saved summary without using an assistant's guess", () => {
    const statement = "My reference in this conversation is maple-82.";
    const summary: BrainMessage = { role: "system", content: "[Conversation summary]\nWe discussed appointments." };
    const questions = Array.from({ length: 15 }, () => turn("Do you need me to share the reference?"));
    const transcript = [turn(statement), answer("Your reference is incorrect-code."), ...filler, ...questions, summary,
      turn("What reference did I give you earlier?")];
    const packed = fitChatContext(transcript);
    expect(packed.messages[0]).toEqual(summary);
    expect(packed.earlierContext?.userTurns).toEqual([{ content: statement, createdAt: at }]);
    expect(JSON.stringify(packed)).not.toContain("incorrect-code");
  });

  it("keeps the original timestamped report request and all scope changes in order", () => {
    const original = turn("Show Payroll closings this week.");
    const result = fitChatContext([
      original, answer("October 26–29"),
      ...Array.from({ length: 52 }, () => [turn("Just Team Fahad"), answer("Team Fahad.")]).flat(),
      turn("Compare against 2026-10-19"),
    ]);
    expect(result.messages).not.toContain(original);
    expect(result.earlierContext?.userTurns?.[0]).toEqual({ content: original.content, createdAt: at });
    expect(result.earlierContext?.userTurns?.at(-1)?.content).toBe("Just Team Fahad");
  });

  it("uses the wider existing window for requests about the whole conversation", () => {
    const transcript = [...filler, turn("Summarize the whole conversation.")];
    expect(fitChatContext(transcript).messages).toEqual(fitMessagesForBrain(transcript));
  });

  it("passes older reporting choices for a natural question about the scope", () => {
    const original = turn("Show Payroll closings this week.");
    const team = turn("Just Team Fahad.");
    const result = fitChatContext([original, team, ...filler, turn("What was our scope?")]);
    expect(result.messages).not.toContainEqual(original);
    expect(result.earlierContext?.userTurns?.slice(0, 2)).toEqual([
      { content: original.content, createdAt: at }, { content: team.content, createdAt: at },
    ]);
  });

  it("carries the timestamped two-source comparison into a short saved follow-up", () => {
    const original = turn("compare this month total HT+LT calls from sales payroll and call scoring app");
    const completed = answer("HT/LT comparison.");
    const repeats = Array.from({ length: 8 }, () => [turn("What’s the gap?"), completed]).flat();
    const result = fitChatContext([original, completed, ...repeats, turn("is there any difference?")]);
    expect(result.messages).not.toContainEqual(original);
    expect(result.earlierContext?.userTurns?.[0]).toEqual({ content: original.content, createdAt: at });
  });

  it("keeps an original citation at the end of the relevant paragraph without keeping unrelated citations", () => {
    const other = "7eaf8791-17dd-45bc-84e4-111a93ffe293";
    const passage = "For appointment attendance, count only appointments with a status of Showed.";
    const prior = answer(`${passage} Booked alone does not count. [${citation}]\n\nFor onboarding, verify the email first. [${other}]`);
    const prompt = turn("What did we decide earlier about appointment attendance?");
    const history = [turn("Show my appointment attendance"), prior];
    const long = fitChatContext([...history, ...filler, prompt]);
    expect(long.earlierContext?.excerpts).toContainEqual({ role: "assistant", content: passage, createdAt: at, citationIds: [citation] });
    expect(fitChatContext([...history, prompt]).earlierContext?.citationIds).toEqual([citation]);
  });
});

it('preserves the end of a long script in both chat request history windows without changing default callers',()=>{
 const script='Spoken script text. '.repeat(3000)+'END OF SCRIPT TEN';
 const recent=[turn('Write ten complete scripts.'),answer(script),turn('Rewrite script ten.')];
 expect(fitChatContext(recent).messages[1].content).not.toContain('END OF SCRIPT TEN');
 const expanded=fitChatContext(recent,{assistantMaxChars:90000});expect(expanded.messages[1].content).toBe(script);
 const long=[...filler,...recent];
 expect(fitChatContext(long,{assistantMaxChars:90000}).messages.find(m=>m.role==='assistant'&&m.content.includes('END OF SCRIPT TEN'))?.content).toBe(script);
});
