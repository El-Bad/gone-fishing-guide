import { describe, expect, it } from "vitest";
import { merge, validate, view, type Publish } from "./lobby";

const now = 1_800_000_000_000;
const pub = (over: Partial<Publish> = {}): Publish => ({
  player: "1", start: now - 3_600_000, map: "The Jungle", day: 7,
  members: [{ pid: "1", name: "Me" }, { pid: "2", name: "Friend" }], removed: [], extras: {}, ...over,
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
