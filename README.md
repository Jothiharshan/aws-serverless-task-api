# AWS Serverless Task API

A moderate serverless REST API built with API Gateway, AWS Lambda, and DynamoDB. The project includes task CRUD routes, input validation, pagination, a least-privilege DynamoDB policy, an API Gateway usage plan, unit tests, and a static demo page.

- **Live website preview:** https://jothiharshan.github.io/aws-serverless-task-api/
- **API source:** `src/handler.js`
- **Infrastructure:** `template.yaml` (AWS SAM)

The GitHub Pages site is a browser-only demo. It does not call a deployed Lambda API. A real API URL is generated only after deploying the SAM stack into an AWS account.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Check API health |
| `GET` | `/tasks?limit=20&cursor=...` | List tasks with pagination |
| `POST` | `/tasks` | Create a task |
| `GET` | `/tasks/{taskId}` | Get one task |
| `PUT` | `/tasks/{taskId}` | Update a task |
| `DELETE` | `/tasks/{taskId}` | Delete a task |

Task statuses are `OPEN`, `IN_PROGRESS`, and `DONE`. Titles are required and limited to 120 characters; descriptions are limited to 500 characters.

## Run tests

Requires Node.js 22 or later:

```sh
npm ci
npm test
```

## Deploy to AWS

You need an AWS account, AWS credentials configured locally, and the AWS SAM CLI. Deployment creates an API Gateway REST API, Lambda function, and on-demand DynamoDB table; AWS usage may incur charges.

```sh
npm ci
sam build
sam deploy --guided
```

Use the `ApiUrl` stack output as the API base URL. The SAM template requires an API Gateway API key and creates a throttled usage plan. Retrieve the key in API Gateway and send it as the `x-api-key` header. API keys are for usage tracking and throttling, not user authentication. Do not commit keys to this repository. For a production API, add a real identity provider/authorizer and review CORS and quotas.

The static website demo can be served from GitHub Pages or uploaded to an S3 bucket. To remove the API resources after practice, delete the SAM/CloudFormation stack from the AWS console.
