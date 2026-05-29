import { describe, expect, it } from "vitest";
import { matchesFilters, parseTaskId, statusFromTask, subjectFromTask, tagLabels, updatePayload } from "./index.js";

const task = {
  gid: "1200123456789",
  name: "Draft launch brief",
  notes: "Create the brief for launch.",
  completed: false,
  created_at: "2026-01-01T00:00:00.000Z",
  modified_at: "2026-01-02T00:00:00.000Z",
  assignee: { gid: "user-1", name: "Sam", email: "sam@example.com" },
  permalink_url: "https://app.asana.com/0/1/1200123456789",
  tags: [{ gid: "tag-1", name: "marketing" }],
  memberships: [{ project: { gid: "project-1", name: "Launch" }, section: { gid: "section-1", name: "Doing" } }],
};

describe("Asana subject mapping", () => {
  it("parses canonical ids and raw gids", () => {
    expect(parseTaskId("asana.task:1200123456789")).toBe("1200123456789");
    expect(parseTaskId("1200123456789")).toBe("1200123456789");
  });

  it("maps Asana completion state", () => {
    expect(statusFromTask(task)).toBe("ready");
    expect(statusFromTask({ ...task, completed: true })).toBe("done");
  });

  it("extracts tag labels", () => {
    expect(tagLabels(task)).toEqual(["marketing"]);
    expect(tagLabels({ ...task, tags: [{ gid: "tag-2" }] })).toEqual(["tag-2"]);
  });

  it("applies list filters locally", () => {
    expect(matchesFilters(task, { labels_all: ["marketing"], assignee: ["Sam"] })).toBe(true);
    expect(matchesFilters(task, { labels_all: ["engineering"] })).toBe(false);
    expect(matchesFilters(task, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
  });

  it("builds partial update payloads", () => {
    expect(updatePayload({ status: "done", assignee: null, custom: { name: "Updated", due_on: "2026-02-01" } })).toEqual({
      data: {
        completed: true,
        assignee: null,
        name: "Updated",
        due_on: "2026-02-01",
      },
    });
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromTask(task)).toMatchObject({
      id: "asana.task:1200123456789",
      kind: "asana.task",
      title: "Draft launch brief",
      status: "ready",
      assignee: "Sam",
      native_status: "incomplete",
    });
  });
});
