import { describe, expect, it } from "vitest";
import { absorb, continues, isLive, full, merge, summary, validate, view, type Publish } from "./lobby";

const now = 1_800_000_000_000;
const pub = (over: Partial<Publish> = {}): Publish => ({
  player: "1", start: now - 3_600_000, map: "The Jungle", day: 7,
  members: [{ pid: "1", name: "Me" }, { pid: "2", name: "Friend" }], removed: [], extras: {}, catches: {}, gambles: {}, ...over,
});

describe("validate", () => {
  it("accepts a normal publish", () => {
    const p = validate({ ...pub(), extras: { "123": [1, 2, 3000, 1.05] } }, now);
    expect(typeof p).toBe("object");
    expect((p as Publish).extras["123"]).toEqual([1, 2, 3000, 1.05]);
  });
  it("rejects junk", () => {
    expect(validate(null, now)).toBeTypeOf("string");
    expect(validate({ ...pub(), player: "abc" }, now)).toBeTypeOf("string");
    expect(validate({ ...pub(), members: [{ pid: "2", name: "x" }] }, now)).toBe("publisher must be a member");
    expect(validate({ ...pub(), start: now + 3_600_000 }, now)).toBe("bad start");
  });
  it("drops avatars from other hosts and bad extras", () => {
    const p = validate({ ...pub(), members: [{ pid: "1", name: "Me", avatar: "https://evil.example/x.png" }], extras: { "9": ["a", 1], "10": [1, 2, null, 99] } }, now) as Publish;
    expect(p.members[0].avatar).toBeUndefined();
    expect(p.extras["9"]).toBeUndefined();
    expect(p.extras["10"]).toEqual([1, 2, null, null]);
  });
});

describe("merge", () => {
  it("starts a lobby, then folds in another member's view", () => {
    const a = merge(null, pub(), now, () => "L1");
    expect(a.id).toBe("L1");
    const b = merge(a, pub({ player: "3", start: now - 7_200_000, members: [{ pid: "3", name: "Third" }, { pid: "1", name: "Me" }] }), now + 1000, () => "X");
    expect(b.id).toBe("L1");
    expect(Object.keys(b.data.members).sort()).toEqual(["1", "2", "3"]);
    expect(b.start).toBe(now - 7_200_000); // earliest start wins: the joiner sees the whole session
  });
  it("a removal sticks until that player publishes themselves", () => {
    const a = merge(null, pub(), now, () => "L1");
    const b = merge(a, pub({ removed: ["2"], members: [{ pid: "1", name: "Me" }] }), now + 1000, () => "X");
    expect(b.data.members["2"]).toBeUndefined();
    const c = merge(b, pub({ player: "3", members: [{ pid: "3", name: "T" }, { pid: "2", name: "Friend" }] }), now + 2000, () => "X");
    expect(c.data.members["2"]).toBeUndefined(); // someone else re-adding them doesn't override
    const d = merge(c, pub({ player: "2", members: [{ pid: "2", name: "Friend" }, { pid: "1", name: "Me" }] }), now + 3000, () => "X");
    expect(d.data.members["2"]).toBeDefined(); // they publish themselves: back in
  });
  it("keeps extras, newest win, and caps them", () => {
    const extras: Publish["extras"] = {};
    for (let i = 0; i < 600; i++) extras[String(i)] = [i, i, null, null];
    let l = merge(null, pub({ extras }), now, () => "L");
    for (let k = 1; k < 8; k++) {
      const more: Publish["extras"] = {};
      for (let i = 0; i < 600; i++) more[String(k * 600 + i)] = [i, i, null, null];
      l = merge(l, pub({ extras: more }), now + k, () => "L");
    }
    expect(Object.keys(l.data.extras).length).toBe(4000);
    expect(l.data.extras["0"]).toBeUndefined();
    expect(l.data.extras["4799"]).toBeDefined();
  });
  it("view hides bookkeeping", () => {
    const v = view(merge(null, pub(), now, () => "L"), false);
    expect(v.members).toEqual([{ pid: "1", name: "Me" }, { pid: "2", name: "Friend" }]);
    expect("extras" in v).toBe(false);
  });
});

describe("stored sessions", () => {
  const c = (pid: string, at: number, w = 10, map = "The Jungle", day = 7) => [pid, "Catfish", w, at, map, day, "Worm", 30] as const;
  it("validate keeps member catches in the session window only", () => {
    const p = validate({ ...pub(), catches: { "1": c("1", now - 1000), "2": c("9", now - 1000), "3": c("2", now - 5 * 3_600_000), "4": ["1", "", 1, now, "x", 1] } }, now) as Publish;
    expect(Object.keys(p.catches)).toEqual(["1"]);
  });
  it("summary: first to last catch, per player, removed players' catches dropped", () => {
    let l = merge(null, pub({ catches: { "1": [...c("1", now - 3_000_000, 5)], "2": [...c("2", now - 600_000, 20, "The Lake", 8)] } }), now, () => "L");
    let sm = summary(l);
    expect([sm.start, sm.end, sm.n, sm.weight, sm.days]).toEqual([now - 3_000_000, now - 600_000, 2, 25, [7, 8]]);
    expect(sm.members.find((m) => m.pid === "2")).toMatchObject({ n: 1, w: 20 });
    l = merge(l, pub({ removed: ["2"], members: [{ pid: "1", name: "Me" }] }), now + 1, () => "X");
    sm = summary(l);
    expect(sm.n).toBe(1); // and the earlier publish's catches survived the merge
    expect(Object.keys(full(l).catches)).toEqual(["1"]);
  });
  it("a publish after a long break is a new session", () => {
    const l = merge(null, pub({ start: now - 2.5 * 3_600_000, catches: { "1": [...c("1", now - 2 * 3_600_000)] } }), now, () => "L");
    expect(continues(l, pub({ start: now - 2 * 3_600_000 }))).toBe(true);
    expect(continues(l, pub({ start: now - 3_600_000 }))).toBe(false);
  });
  it("absorbs a partial lobby of the same crew", () => {
    const a = merge(null, pub({ members: [{ pid: "1", name: "Me" }], catches: { "1": [...c("1", now - 1000)] } }), now, () => "A");
    const b = merge(null, pub({ player: "2", start: now - 7_200_000, members: [{ pid: "2", name: "Friend" }], catches: { "2": [...c("2", now - 2000)] } }), now, () => "B");
    const m = absorb(a, b);
    expect(m.id).toBe("A");
    expect(m.start).toBe(now - 7_200_000);
    expect(Object.keys(m.data.members).sort()).toEqual(["1", "2"]);
    expect(Object.keys(m.data.catches!).sort()).toEqual(["1", "2"]);
  });
});

describe("liveness", () => {
  it("needs a recent catch, not just a recent publish", () => {
    const l = merge(null, pub({ start: now - 3 * 3_600_000, catches: { "1": ["1", "Carp", 3, now - 2 * 3_600_000, "The Lake", 1, null, null] } }), now, () => "L");
    expect(isLive(l, now)).toBe(false);
    const m = merge(l, pub({ start: now - 3 * 3_600_000, catches: { "2": ["2", "Carp", 3, now - 60_000, "The Lake", 1, null, null] } }), now, () => "L");
    expect(isLive(m, now)).toBe(true);
    expect(isLive(merge(null, pub({ start: now - 10 * 60_000 }), now, () => "N"), now)).toBe(true); // a crew that hasn't caught anything yet
  });
});

describe("gambles", () => {
  it("are validated, kept across merges and summed per player", () => {
    const p = validate({ ...pub(), gambles: { "5": ["2", "Perch", 4, 1, now - 1000], "6": ["9", "Perch", 4, 1, now - 1000], "7": ["1", "Burbot", 10, 30, now - 2000] } }, now) as Publish;
    expect(Object.keys(p.gambles).sort()).toEqual(["5", "7"]);
    let l = merge(null, p, now, () => "L");
    l = merge(l, pub({ gambles: { "8": ["1", "Carp", 5, 6, now - 500] } }), now + 1, () => "X");
    const sm = summary(l);
    expect([sm.nGambles, sm.gambleNet]).toEqual([3, 18]);
    expect(sm.members.find((m) => m.pid === "1")).toMatchObject({ g: 2, gnet: 21 });
    expect(Object.keys(full(l).gambles).sort()).toEqual(["5", "7", "8"]);
  });
});
