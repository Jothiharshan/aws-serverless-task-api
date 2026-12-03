import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

class BadRequest extends Error {}

const responseHeaders = {
  "access-control-allow-headers": "Content-Type,X-Api-Key",
  "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  "access-control-allow-origin": "*",
  "content-type": "application/json",
};

function respond(statusCode, payload) {
  return {
    statusCode,
    headers: responseHeaders,
    body: statusCode === 204 ? "" : JSON.stringify(payload),
  };
}

function parseBody(event) {
  if (typeof event.body !== "string" || event.body.length === 0) {
    throw new BadRequest("Request body must be valid JSON.");
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new BadRequest("Request body must be valid JSON.");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequest("Request body must be a JSON object.");
  }

  return body;
}

function assertKnownFields(body, allowedFields) {
  const unknownField = Object.keys(body).find(
    (field) => !allowedFields.includes(field),
  );
  if (unknownField) {
    throw new BadRequest(`Unsupported field: ${unknownField}.`);
  }
}

function normalizeTitle(value) {
  if (typeof value !== "string") {
    throw new BadRequest("title must be a string.");
  }

  const title = value.trim();
  if (title.length === 0 || title.length > 120) {
    throw new BadRequest("title must contain 1 to 120 characters.");
  }

  return title;
}

function normalizeDescription(value) {
  if (value === undefined) {
    return "";
  }
  if (typeof value !== "string" || value.length > 500) {
    throw new BadRequest("description must be a string of at most 500 characters.");
  }
  return value.trim();
}

function decodeCursor(value) {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > 2048) {
    throw new BadRequest("cursor is invalid.");
  }

  try {
    const key = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!key || typeof key.id !== "string") {
      throw new Error("Invalid cursor shape.");
    }
    return key;
  } catch {
    throw new BadRequest("cursor is invalid.");
  }
}

function encodeCursor(key) {
  return key ? Buffer.from(JSON.stringify(key)).toString("base64url") : null;
}

function getLimit(value) {
  if (value === undefined) {
    return 20;
  }
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new BadRequest("limit must be an integer from 1 to 50.");
  }
  return limit;
}

export function createHandler(repository, { idFactory = randomUUID, clock = () => new Date() } = {}) {
  return async function handle(event) {
    const method = event.httpMethod ?? "";
    const resource = event.resource ?? "";
    const route = `${method.toUpperCase()} ${resource}`;

    try {
      if (route === "GET /health") {
        return respond(200, { status: "ok", service: "serverless-task-api" });
      }

      if (route === "GET /tasks") {
        const query = event.queryStringParameters ?? {};
        const result = await repository.list({
          limit: getLimit(query.limit),
          cursor: decodeCursor(query.cursor),
        });
        return respond(200, {
          items: result.items,
          nextCursor: encodeCursor(result.cursor),
        });
      }

      if (route === "POST /tasks") {
        const body = parseBody(event);
        assertKnownFields(body, ["title", "description"]);
        const timestamp = clock().toISOString();
        const task = {
          id: idFactory(),
          title: normalizeTitle(body.title),
          description: normalizeDescription(body.description),
          status: "OPEN",
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        await repository.create(task);
        return respond(201, task);
      }

      const taskId = event.pathParameters?.taskId;
      if (route === "GET /tasks/{taskId}") {
        if (!taskId) {
          throw new BadRequest("taskId is required.");
        }
        const task = await repository.get(taskId);
        return task ? respond(200, task) : respond(404, { message: "Task not found." });
      }

      if (route === "PUT /tasks/{taskId}") {
        if (!taskId) {
          throw new BadRequest("taskId is required.");
        }
        const body = parseBody(event);
        assertKnownFields(body, ["title", "description", "status"]);
        if (Object.keys(body).length === 0) {
          throw new BadRequest("Provide at least one field to update.");
        }

        const current = await repository.get(taskId);
        if (!current) {
          return respond(404, { message: "Task not found." });
        }

        const updated = {
          ...current,
          ...(body.title === undefined ? {} : { title: normalizeTitle(body.title) }),
          ...(body.description === undefined
            ? {}
            : { description: normalizeDescription(body.description) }),
          ...(body.status === undefined ? {} : { status: normalizeStatus(body.status) }),
          updatedAt: clock().toISOString(),
        };
        return respond(200, await repository.update(updated));
      }

      if (route === "DELETE /tasks/{taskId}") {
        if (!taskId) {
          throw new BadRequest("taskId is required.");
        }
        const deleted = await repository.delete(taskId);
        return deleted ? respond(204) : respond(404, { message: "Task not found." });
      }

      return respond(404, { message: "Route not found." });
    } catch (error) {
      if (error instanceof BadRequest) {
        return respond(400, { message: error.message });
      }
      console.error("Task API request failed.", error);
      return respond(500, { message: "An unexpected error occurred." });
    }
  };
}

function normalizeStatus(value) {
  const allowedStatuses = ["OPEN", "IN_PROGRESS", "DONE"];
  if (!allowedStatuses.includes(value)) {
    throw new BadRequest(`status must be one of: ${allowedStatuses.join(", ")}.`);
  }
  return value;
}

function createDynamoRepository() {
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const tableName = () => {
    if (!process.env.TASKS_TABLE) {
      throw new Error("TASKS_TABLE is not configured.");
    }
    return process.env.TASKS_TABLE;
  };

  return {
    async list({ limit, cursor }) {
      const result = await client.send(
        new ScanCommand({
          TableName: tableName(),
          Limit: limit,
          ExclusiveStartKey: cursor,
        }),
      );
      return { items: result.Items ?? [], cursor: result.LastEvaluatedKey };
    },
    async get(id) {
      const result = await client.send(
        new GetCommand({ TableName: tableName(), Key: { id } }),
      );
      return result.Item ?? null;
    },
    async create(task) {
      await client.send(
        new PutCommand({
          TableName: tableName(),
          Item: task,
          ConditionExpression: "attribute_not_exists(id)",
        }),
      );
      return task;
    },
    async update(task) {
      const result = await client.send(
        new UpdateCommand({
          TableName: tableName(),
          Key: { id: task.id },
          UpdateExpression:
            "SET #title = :title, #description = :description, #status = :status, #updatedAt = :updatedAt",
          ConditionExpression: "attribute_exists(id)",
          ExpressionAttributeNames: {
            "#description": "description",
            "#status": "status",
            "#title": "title",
            "#updatedAt": "updatedAt",
          },
          ExpressionAttributeValues: {
            ":description": task.description,
            ":status": task.status,
            ":title": task.title,
            ":updatedAt": task.updatedAt,
          },
          ReturnValues: "ALL_NEW",
        }),
      );
      return result.Attributes;
    },
    async delete(id) {
      const result = await client.send(
        new DeleteCommand({
          TableName: tableName(),
          Key: { id },
          ReturnValues: "ALL_OLD",
        }),
      );
      return result.Attributes ?? null;
    },
  };
}

export const handler = createHandler(createDynamoRepository());
