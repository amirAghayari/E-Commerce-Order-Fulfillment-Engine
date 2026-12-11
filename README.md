<div align="center">

<img src="https://nestjs.com/img/logo-small.svg" width="96" alt="NestJS logo" />

# Order Management Backend

**An event-driven NestJS backend for the full order lifecycle: catalog, orders, inventory, payments, shipping and loyalty.**

[![NestJS](https://img.shields.io/badge/NestJS-E0234E?style=for-the-badge&logo=nestjs&logoColor=white)](https://nestjs.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io)
[![BullMQ](https://img.shields.io/badge/BullMQ-Queues-FF4F64?style=for-the-badge)](https://docs.bullmq.io)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![Swagger](https://img.shields.io/badge/OpenAPI-Swagger-85EA2D?style=for-the-badge&logo=swagger&logoColor=black)](http://localhost:3000/api/docs)

[Quick Start](#-quick-start) •
[Architecture](#-architecture) •
[API Reference](#-api-reference) •
[Reliability](#-reliability--health) •
[Testing](#-testing)

</div>

---

## Table of Contents

- [Overview](#-overview)
- [Highlights](#-highlights)
- [Architecture](#-architecture)
- [Quick Start](#-quick-start)
- [Configuration](#-configuration)
- [API Reference](#-api-reference)
- [How It Works](#-how-it-works)
- [Reliability & Health](#-reliability--health)
- [Testing](#-testing)
- [Deployment](#-deployment)
- [Observability](#-observability)
- [Resources](#-resources)
- [License](#-license)

---

## Overview

This project is a modular, event-driven backend built with [NestJS](https://nestjs.com) and TypeScript. It takes an order from creation through inventory reservation, payment, shipment and loyalty rewards, using PostgreSQL for persistence, Redis and BullMQ for durable scheduled jobs, and a transactional outbox for dependable event delivery.

Interactive API documentation (Swagger / OpenAPI) is served at **<http://localhost:3000/api/docs>** once the app is running.

## Highlights

|     | Feature                       | Description                                                                                                                       |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 🛒  | **Server-side pricing**       | Prices are fetched from Catalog through a typed event contract and stored as item snapshots. Client-supplied prices are rejected. |
| 📦  | **Atomic inventory**          | Stock is reserved atomically; the result updates the order to `AWAITING_PAYMENT` or `FAILED`.                                     |
| ⏳  | **Durable expiration**        | A BullMQ job expires unpaid orders after 15 minutes by default (configurable).                                                    |
| 💳  | **Idempotent payments**       | A payment event ID can only debit once; retries replay the saved result.                                                          |
| 📮  | **Transactional outbox**      | Domain events are written in the same transaction as state changes, then delivered with exponential backoff.                      |
| 🚚  | **One shipment per order**    | Shipping verifies payment and emits `shipment.dispatched` with a tracking code.                                                   |
| 🎁  | **Loyalty & notifications**   | One loyalty point per paid order, plus simulated notifications, as best-effort side effects.                                      |
| 🩺  | **Health checks & JSON logs** | `GET /health` checks PostgreSQL and Redis; logs are structured for easy correlation.                                              |

## Architecture

The system is split into focused modules that communicate through typed domain events.

| Module          | Responsibility                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------- |
| **Catalog**     | Source of truth for products and authoritative prices.                                              |
| **Orders**      | Creates and persists orders, snapshots prices, calculates totals, and owns order state transitions. |
| **Inventory**   | Reserves and releases stock in response to order events.                                            |
| **Expirations** | Schedules and runs BullMQ jobs that expire unpaid orders.                                           |
| **Payments**    | Demo wallet: funding, idempotent payments and refunds.                                              |
| **Shipping**    | Creates a single shipment per paid order and emits the tracking code.                               |
| **Engagement**  | Records loyalty points and simulated notifications.                                                 |

### Order lifecycle

```mermaid
flowchart LR
    A([POST /orders]) --> B[order.placed]
    B --> C{Inventory}
    C -- reserved --> D[AWAITING_PAYMENT]
    C -- insufficient --> E[FAILED]
    D -- payment.completed --> F[SHIPPED]
    D -- cancelled --> G[Reservation released]
    D -- 15 min timeout --> H[order.expired]
    H --> G
```

### Event flow

```mermaid
sequenceDiagram
    participant C as Client
    participant O as Orders
    participant K as Catalog
    participant I as Inventory
    participant X as Expirations
    participant P as Payments
    participant S as Shipping
    participant E as Engagement

    C->>O: POST /orders
    O->>K: Request authoritative prices
    K-->>O: Prices
    O->>O: Persist order + price snapshots
    O-)I: order.placed
    I-)O: inventory.reserved / inventory.insufficient
    I-)X: Schedule expiration job
    C->>P: POST /payments
    P-)O: payment.completed
    P-)S: payment.completed
    S-)O: shipment.dispatched
    P-)E: payment.completed
    S-)E: shipment.dispatched
```

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org) and npm
- [Docker](https://www.docker.com) with Docker Compose (for PostgreSQL and Redis)

### Installation

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file (PowerShell)
if (!(Test-Path .env)) { Copy-Item .env.example .env }

# 3. Start PostgreSQL and Redis
docker compose up -d

# 4. Apply database migrations
npm run db:run

# 5. Start the app in watch mode
npm run start:dev
```

> **Note:** On macOS or Linux, replace step 2 with `cp -n .env.example .env`.

Then open the Swagger UI at **<http://localhost:3000/api/docs>**.

### Run modes

```bash
# development
npm run start

# watch mode
npm run start:dev

# production mode
npm run start:prod
```

## Configuration

Copy `.env.example` to `.env` and adjust the values. The example connection URLs use the host ports published by `docker-compose.yml`; if you change the database or Redis credentials, update the matching URL **and** the Compose variables in `.env`.

| Variable                                 | Description                                                             | Default    |
| ---------------------------------------- | ----------------------------------------------------------------------- | ---------- |
| `ORDER_EXPIRATION_MS`                    | Delay before an unpaid order expires, in milliseconds.                  | 15 minutes |
| `NODE_ENV`                               | Wallet demo endpoints respond only when set to `development` or `test`. | n/a        |
| `CATALOG_TEST_DATABASE_URL`              | Disposable PostgreSQL database used by the integration tests.           | n/a        |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` | Credentials for [NestJS Observe](#-observability) in production.        | n/a        |

## API Reference

Full, interactive documentation lives in Swagger at `/api/docs`. The main endpoints are:

| Method | Endpoint                | Description                                                         |
| ------ | ----------------------- | ------------------------------------------------------------------- |
| `POST` | `/orders`               | Create an order.                                                    |
| `POST` | `/payments`             | Pay an order. 🧪 _Demo, development/test only_                      |
| `POST` | `/wallets/:userId/fund` | Fund a test wallet. 🧪 _Demo, development/test only_                |
| `GET`  | `/health`               | Check PostgreSQL and Redis. Returns `503` if either is unavailable. |

### Create an order

`POST /orders`

```json
{
  "userId": "user-123",
  "items": [{ "productId": "<product-id>", "quantity": 2 }]
}
```

Prices must **not** be sent. They are resolved from Catalog and stored as snapshots; any client-supplied price is rejected.

### Fund a test wallet

`POST /wallets/:userId/fund`

```json
{ "eventId": "<uuid>", "amountMinor": 5000 }
```

### Pay an order

`POST /payments`

```json
{
  "eventId": "<uuid>",
  "orderId": "<uuid>",
  "userId": "user-123"
}
```

The wallet works in **integer minor currency units**. The payment amount and ownership are always loaded from Orders and are never accepted from the request.

> ⚠️ **Security notice**
> Both wallet demo endpoints return `404` unless `NODE_ENV` is `development` or `test`. Authentication is not implemented yet, so these endpoints **must not** be used as production financial endpoints.

## How It Works

### Orders

1. `POST /orders` accepts a `userId` and `items` (`productId` and `quantity`).
2. Orders synchronously requests authoritative prices through its pricing port and the typed Catalog event contract.
3. Prices are stored as item snapshots, totals are calculated, and the order and its items are persisted.
4. The `order.placed` event is emitted.

### Inventory

- Listens for `order.placed` and reserves stock atomically.
- Synchronously emits `inventory.reserved` or `inventory.insufficient`, moving the order to `AWAITING_PAYMENT` or `FAILED`.
- `order.cancelled` and `order.expired` release reservations and emit `inventory.released`.

### Expirations

- A durable BullMQ job is scheduled when inventory is reserved.
- Unpaid orders expire after **15 minutes** by default. Override with `ORDER_EXPIRATION_MS`.
- Successful payment and cancellation remove the pending job.
- The worker atomically checks the Orders state before expiring an order.

### Payments

- A payment event ID can debit only once; retries replay the saved result and event.
- Expiring or cancelling a completed order refunds its wallet exactly once.

### Shipping

- On `payment.completed`, Shipping verifies the order payment through a typed event contract.
- It creates at most one shipment per order and emits `shipment.dispatched` with a tracking code.
- Orders then transitions the paid order to `SHIPPED`.

### Engagement

- Listens for payment, expiry and dispatch events.
- Records a single loyalty point per paid order and simulated notifications in PostgreSQL.
- These are **best-effort** side effects: listener errors are suppressed and logged by Nest so they never block order processing, and failed engagement writes are not retried.

## Reliability & Health

| Concern                    | Approach                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Migrations**             | Versioned. Run `npm run db:run` before starting the application.                                                                                                                                  |
| **Event delivery**         | Important domain events are written to the PostgreSQL `outbox_events` table in the same transaction as their state changes, then delivered by the in-process poller.                              |
| **Retries**                | Failed deliveries retry with exponential backoff. After 12 attempts they stay in the table with `dead_at` and `last_error` set for investigation. Delivered and dead-letter records are retained. |
| **Payment vs. expiration** | They compete through row-locked state transitions. A payment must claim an order before charging its wallet.                                                                                      |
| **Stale claims**           | A stale `PAYMENT_PROCESSING` claim is recovered after its two-minute lease, and late payments are compensated.                                                                                    |
| **Atomic debits**          | Payment debits and their outcome events are committed atomically.                                                                                                                                 |
| **Health endpoint**        | `GET /health` checks PostgreSQL and Redis and returns HTTP `503` if either is down.                                                                                                               |
| **Logging**                | JSON logs. Event-delivery records include `eventId`, `eventName` and `orderId` when available.                                                                                                    |
| **Queue retries**          | BullMQ expiration jobs retry with backoff; failed jobs are retained (up to 100 per queue).                                                                                                        |

## Testing

```bash
# unit tests
npm run test

# e2e tests
npm run test:e2e

# test coverage
npm run test:cov
```

The inventory concurrency and Orders persistence integration tests run when `CATALOG_TEST_DATABASE_URL` points to a **disposable** PostgreSQL database. Each test creates and removes a uniquely named temporary schema.

## Deployment

When you're ready to deploy to production, review the official [NestJS deployment documentation](https://docs.nestjs.com/deployment). Before going live:

- Run `npm run db:run` to apply migrations.
- Set `NODE_ENV=production` so the demo wallet endpoints are disabled.
- Add authentication before exposing any payment-related functionality.
- Set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` if you use NestJS Observe.

NestJS also offers [Mau](https://mau.nestjs.com), an official platform for deploying NestJS applications on AWS:

```bash
npm install -g @nestjs/mau
mau deploy
```

## Observability

This project is already instrumented with [NestJS Observe](https://observe.nestjs.com), which provides distributed tracing, metrics, centralized logging, error tracking and alerting.

To connect it, run the command below and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link). You can sign up for free if you have no account.

```bash
npx @nestjs/observe link
```

This writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Prefer to do it by hand? Create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com) and set the pair as environment variables. The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first.

## Resources

- 📘 [NestJS Documentation](https://docs.nestjs.com)
- 💬 [NestJS Discord](https://discord.gg/G7Qnnhy)
- 🎓 [Official video courses](https://courses.nestjs.com/)
- 🔍 [NestJS Devtools](https://devtools.nestjs.com), to visualize your application graph
- 🏢 [Enterprise support](https://enterprise.nestjs.com)
- 💼 [NestJS Jobs board](https://jobs.nestjs.com)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

<div align="center">

Built with [NestJS](https://nestjs.com) ❤️

</div>
