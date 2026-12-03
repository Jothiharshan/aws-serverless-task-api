import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.js";

function createRepository(seed = []) {
  const tasks = new Map(seed.map((task) => [task.id, structuredClone(task)]));

  return {
    tasks,
    async list({ limit, cursor }) {
      const all = [...tasks.values()];
      const start = cursor ? all.findIndex((task) => task.id === cursor.id) + 1 : 0;
      const items = all.slice(start, start + limit);
      const hasMore = start + limit < all.length;
      return {
        items,
        cursor: hasMore ? { id: items.at(-1).id } : undefined,
      };
    },
    async get(id) {
      return tasks.get(id) ?? null;
    },
    async create(task) {
      tasks.set(task.id, structuredClone(task));
      return task;
    },
    async update(task) {
      tasks.set(task.id, structuredClone(task));
      return task;
    },
    async delete(id) {
      const task = tasks.get(id) ?? null;
      tasks.delete(id);
      return task;
    },
  };
}

function makeEvent(httpMethod, resource, options = {}) {
  return {
    httpMethod,
    resource,
    body: options.body,
    pathParameters: options.pathParameters,
    queryStringParameters: options.queryStringParameters,
  };
}

function parseResponse(response) {
  return response.body ? JSON.parse(response.body) : null;
}

test("health route reports the service status", async () => {
  const handle = createHandler(createRepository());
  const response = await handle(makeEvent("GET", "/health"));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(parseResponse(response), {
    status: "ok",
    service: "serverless-task-api",
  });
});

test("create validates and stores a normalized task", async () => {
  const repository = createRepository();
  const handle = createHandler(repository, {
    idFactory: () => "task-1",
    clock: () => new Date("2026-01-02T03:04:05.000Z"),
  });
  const response = await handle(
    makeEvent("POST", "/tasks", {
      body: JSON.stringify({ title: "  Ship API  ", description: "  first release " }),
    }),
  );

  assert.equal(response.statusCode, 201);
  assert.deepEqual(parseResponse(response), {
    id: "task-1",
    title: "Ship API",
    description: "first release",
    status: "OPEN",
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:05.000Z",
  });
  assert.equal(repository.tasks.size, 1);
});

test("create rejects an empty title and unsupported fields", async () => {
  const handle = createHandler(createRepository());
  const emptyTitle = await handle(
    makeEvent("POST", "/tasks", { body: JSON.stringify({ title: "  " }) }),
  );
  const extraField = await handle(
    makeEvent("POST", "/tasks", {
      body: JSON.stringify({ title: "Valid", admin: true }),
    }),
  );

  assert.equal(emptyTitle.statusCode, 400);
  assert.equal(extraField.statusCode, 400);
});

test("update changes allowed fields and rejects invalid status", async () => {
  const repository = createRepository([
    {
      id: "task-1",
      title: "Draft",
      description: "",
      status: "OPEN",
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:05.000Z",
    },
  ]);
  const handle = createHandler(repository);
  const updated = await handle(
    makeEvent("PUT", "/tasks/{taskId}", {
      body: JSON.stringify({ status: "DONE" }),
      pathParameters: { taskId: "task-1" },
    }),
  );
  const invalid = await handle(
    makeEvent("PUT", "/tasks/{taskId}", {
      body: JSON.stringify({ status: "INVALID" }),
      pathParameters: { taskId: "task-1" },
    }),
  );

  assert.equal(updated.statusCode, 200);
  assert.equal(parseResponse(updated).status, "DONE");
  assert.equal(invalid.statusCode, 400);
});

test("get and delete return 404 for a missing task", async () => {
  const handle = createHandler(createRepository());
  const options = { pathParameters: { taskId: "missing" } };
  const getResponse = await handle(makeEvent("GET", "/tasks/{taskId}", options));
  const deleteResponse = await handle(makeEvent("DELETE", "/tasks/{taskId}", options));

  assert.equal(getResponse.statusCode, 404);
  assert.equal(deleteResponse.statusCode, 404);
});

test("list validates limits and returns a cursor for additional pages", async () => {
  const repository = createRepository([
    { id: "task-1" },
    { id: "task-2" },
    { id: "task-3" },
  ]);
  const handle = createHandler(repository);
  const page = await handle(
    makeEvent("GET", "/tasks", { queryStringParameters: { limit: "2" } }),
  );
  const invalid = await handle(
    makeEvent("GET", "/tasks", { queryStringParameters: { limit: "51" } }),
  );

  assert.equal(page.statusCode, 200);
  assert.equal(parseResponse(page).items.length, 2);
  assert.equal(typeof parseResponse(page).nextCursor, "string");
  assert.equal(invalid.statusCode, 400);
});
