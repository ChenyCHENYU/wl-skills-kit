import { describe, it, expect, vi } from "vitest";
import { useVerifiedEdit, writeOutcome } from "../profiles/robot-admin/templates/useVerifiedEdit";

function session() {
  const draft = { id: "u28", name: "待更新", items: [{ key: "line", count: 0 }], revision: 3 };
  const row = { ...structuredClone(draft), revision: 4 };
  const adapter = {
    snapshot: () => ({ command: draft, expected: draft }),
    current: vi.fn(() => true),
    validate: vi.fn(async () => true),
    save: vi.fn(async (command: typeof draft): Promise<"accepted" | "rejected" | "unknown"> => command.id ? "accepted" : "rejected"),
    read: vi.fn(async () => row),
    matches: (input: typeof draft, result: typeof row) => result.id === input.id && result.name === input.name
      && result.revision > input.revision && result.items[0].count === input.items[0].count,
    apply: vi.fn(),
  };
  return { draft, row, ...adapter, ...useVerifiedEdit(adapter) };
}

describe("RobotAdmin edit session", () => {
  it("locks before validation, snapshots nested edits and refuses duplicate writes", async () => {
    const ui = session();
    const first = ui.submit();
    expect(ui.editable.value).toBe(false);
    await Promise.all([first, ui.submit()]);
    expect(ui.save).toHaveBeenCalledTimes(1);
    expect(ui.save.mock.calls[0][0].items[0].count).toBe(0);
    expect(ui.phase.value).toBe("verified");
    await ui.submit();
    expect(ui.save).toHaveBeenCalledTimes(1);
  });
  it("keeps invalid or explicitly rejected drafts available for corrections", async () => {
    const ui = session();
    ui.validate.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error());
    await ui.submit();
    await ui.submit();
    expect(ui.phase.value).toBe("invalid");
    expect(ui.save).not.toHaveBeenCalled();
    ui.save.mockResolvedValueOnce("rejected");
    await ui.submit();
    expect(ui.phase.value).toBe("rejected");
    expect(ui.editable.value).toBe(true);
    expect(ui.read).not.toHaveBeenCalled();
    await ui.submit();
    expect(ui.apply).toHaveBeenCalledTimes(1);
  });
  it("retries only reads after an unknown write, and distinguishes observation from acknowledgement", async () => {
    const ui = session();
    ui.save.mockRejectedValueOnce(new Error("timeout"));
    await ui.submit();
    expect(ui.phase.value).toBe("unknown");
    await ui.submit();
    expect(ui.read).not.toHaveBeenCalled();
    await Promise.all([ui.recheck(), ui.recheck()]);
    expect(ui.read).toHaveBeenCalledTimes(1);
    expect(ui.save).toHaveBeenCalledTimes(1);
    expect(ui.phase.value).toBe("observed");
  });
  it("withholds success on a wrong row, stale version, failed refresh or failed local apply", async () => {
    const ui = session();
    ui.read.mockResolvedValueOnce({ ...ui.row, id: "other" }).mockResolvedValueOnce({ ...ui.row, revision: 3 }).mockRejectedValueOnce(new Error());
    ui.apply.mockImplementationOnce(() => { throw new Error(); });
    await ui.submit();
    const verifyStep = async (i: number) => {
      expect(ui.phase.value).toBe("unconfirmed");
      expect(ui.apply).toHaveBeenCalledTimes(i < 3 ? 0 : 1);
      await Promise.all([ui.submit(), ui.recheck()]);
    };
    await verifyStep(0);
    await verifyStep(1);
    await verifyStep(2);
    await verifyStep(3);
    expect(ui.save).toHaveBeenCalledTimes(1);
    expect(ui.phase.value).toBe("verified");
  });
  it("prevents stale validation and closed sessions from painting across identities", async () => {
    const ui = session();
    const stale = ui.submit();
    ui.current.mockReturnValue(false);
    await stale;
    expect(ui.save).not.toHaveBeenCalled();
    const next = session();
    next.read.mockImplementation(async () => { next.close(); return next.row; });
    await next.submit();
    expect(next.phase.value).toBe("closed");
    expect(next.apply).not.toHaveBeenCalled();
  });
});

describe("acknowledgement, validation and KeepAlive", () => {
  it("checks exact write codes before a void API discards the envelope", () => {
    const classify = (value: unknown) => writeOutcome(value, [0, "0"], [42201]);
    expect(classify({code: 0, data: null})).toBe("accepted");
    expect(classify({code: "0", data: 0})).toBe("accepted");
    expect(classify({code: 0, data: {affectedRows: 1}})).toBe("accepted");
    for (const affectedRows of [0, 2, -1, "1", null]) expect(classify({code: 0, data: {affectedRows}})).toBe("unknown");
    expect(classify({code: 42201})).toBe("rejected");
    for (const payload of [{code: 0, data: false}, null, undefined, {}, {code: "42201"}, {code: 2000}, {code: 409}])
      expect(classify(payload)).toBe("unknown");
    expect(writeOutcome({code: 0}, [0], [0])).toBe("unknown");
  });
  it("does not submit a changed command after validation or apply over a newer draft", async () => {
    const ui = session();
    const first = ui.submit();
    ui.draft.items[0].count = 7;
    await first;
    expect(ui.phase.value).toBe("changed");
    expect(ui.save).not.toHaveBeenCalled();
    ui.draft.items[0].count = 0;
    ui.read.mockImplementationOnce(async () => { ui.draft.name = "新草稿"; return ui.row; });
    await ui.submit();
    expect(ui.apply).not.toHaveBeenCalled();
    expect(ui.phase.value).toBe("unconfirmed");
    expect(ui.editable.value).toBe(false);
  });
  it("isolates aliased commands and protects the original expectation from adapter changes", async () => {
    const ui = session();
    ui.save.mockImplementationOnce(async command => { command.items[0].count = 7; return "accepted"; });
    await ui.submit();
    expect(ui.phase.value).toBe("verified");
    expect(ui.draft.items[0].count).toBe(0);
  });
  it("cancels preflight across even a quick tab switch while keeping the editor usable", async () => {
    const ui = session();
    const first = ui.submit();
    ui.suspend();
    expect(ui.editable.value).toBe(false);
    ui.resume();
    await first;
    expect(ui.save).not.toHaveBeenCalled();
    await ui.submit();
    expect(ui.phase.value).toBe("verified");
  });
  it.each(["unknown", "accepted"] as const)("keeps %s writes locked across tabs and permits only re-reading", async outcome => {
      const ui = session();
      ui.save.mockImplementationOnce(async () => { ui.suspend(); return outcome; });
      await ui.submit();
      await ui.recheck();
      expect(ui.read).not.toHaveBeenCalled();
      ui.resume();
      await ui.submit();
      await ui.recheck();
      expect(ui.save).toHaveBeenCalledTimes(1);
      expect(ui.phase.value).toBe(outcome === "accepted" ? "verified" : "observed");
  });
  it("does not paint a late read or report a rejected async apply as saved", async () => {
    const ui = session();
    ui.read.mockImplementationOnce(async () => { ui.suspend(); ui.resume(); return ui.row; });
    await ui.submit();
    expect(ui.apply).not.toHaveBeenCalled();
    ui.apply.mockRejectedValueOnce(new Error("late failure"));
    await ui.recheck();
    expect(ui.phase.value).toBe("unconfirmed");
    await ui.recheck();
    expect(ui.save).toHaveBeenCalledTimes(1);
    expect(ui.phase.value).toBe("verified");
  });
  it("does not resume across identity changes or when session lookup fails", async () => {
    const ui = session();
    ui.suspend();
    ui.current.mockImplementationOnce(() => { throw Error("identity unavailable"); });
    ui.resume();
    await ui.submit();
    expect(ui.phase.value).toBe("closed");
    expect(ui.save).not.toHaveBeenCalled();
  });
});
