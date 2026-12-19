<div align="center">

<img src="https://nestjs.com/img/logo-small.svg" width="96" alt="NestJS logo" />

# E-Commerce Order Fulfillment Engine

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

| | Feature | Description |
|---|---|---|
| 🛒 | **Server-side pricing** | Prices are fetched from Catalog through a typed event contract and stored as item snapshots. Client-supplied prices are rejected. |
| 📦 | **Atomic inventory** | Stock is reserved atomically; the result updates the order to `AWAITING_PAYMENT` or `FAILED`. |
| ⏳ | **Durable expiration** | A BullMQ job expires unpaid orders after 15 minutes by default (configurable). |
| 💳 | **Idempotent payments** | A payment event ID can only debit once; retries replay the saved result. |
| 📮 | **Transactional outbox** | Domain events are written with state changes, ordered per aggregate, and delivered at least once with bounded retries. |
| 🚚 | **One shipment per order** | Shipping verifies payment and emits `shipment.dispatched` with a tracking code. |
| 🎁 | **Loyalty & notifications** | One loyalty point per paid order, plus simulated notifications, with transactional Inbox deduplication and Outbox retries. |
| 🩺 | **Health checks & JSON logs** | `GET /health` checks PostgreSQL and Redis; logs are structured for easy correlation. |

## Architecture

The system is split into focused modules that communicate through typed domain events.

| Module | Responsibility |
|---|---|
| **Catalog** | Source of truth for products and authoritative prices. |
| **Orders** | Creates and persists orders, snapshots prices, calculates totals, and owns order state transitions. |
| **Inventory** | Reserves and releases stock in response to order events. |
| **Expirations** | Schedules and runs BullMQ jobs that expire unpaid orders. |
| **Payments** | Demo wallet: funding, idempotent payments and refunds. |
| **Shipping** | Creates a single shipment per paid order and emits the tracking code. |
| **Engagement** | Records loyalty points and simulated notifications. |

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

| Variable | Description | Default |
|---|---|---|
| `ORDER_EXPIRATION_MS` | Delay before an unpaid order expires, in milliseconds. | 15 minutes |
| `EVENT_OUTBOX_MAX_ATTEMPTS` | Maximum attempts before a retryable event enters dead-letter state. | 12 |
| `EVENT_OUTBOX_BASE_DELAY_MS` / `EVENT_OUTBOX_MAX_DELAY_MS` | Exponential retry delay floor and cap, in milliseconds. | 1,000 / 60,000 |
| `EVENT_OUTBOX_JITTER_MS` | Maximum non-negative retry jitter, in milliseconds. Set to `0` to disable. | 1,000 |
| `EVENT_OUTBOX_POLL_INTERVAL_MS` | Relay poll interval, in milliseconds. | 1,000 |
| `EVENT_OUTBOX_LEASE_MS` | Duration of a relay claim before another worker may recover it. | 300,000 |
| `NODE_ENV` | Wallet demo endpoints respond only when set to `development` or `test`. | n/a |
| `CATALOG_TEST_DATABASE_URL` | Disposable PostgreSQL database used by the integration tests. | n/a |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` | Credentials for [NestJS Observe](#-observability) in production. | n/a |

## API Reference

Full, interactive documentation lives in Swagger at `/api/docs`. The main endpoints are:

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/orders` | Create an order. |
| `POST` | `/payments` | Pay an order. 🧪 *Demo, development/test only* |
| `POST` | `/wallets/:userId/fund` | Fund a test wallet. 🧪 *Demo, development/test only* |
| `GET` | `/health` | Check PostgreSQL and Redis. Returns `503` if either is unavailable. |

### Create an order

`POST /orders`

```json
{
  "userId": "user-123",
  "items": [
    { "productId": "<product-id>", "quantity": 2 }
  ]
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
- The Inbox claim and engagement writes share a PostgreSQL transaction. Listener failures propagate to the Outbox Relay and are retried; a permanently failing event is dead-lettered and blocks only its aggregate stream.

## Reliability & Health

| Concern | Approach |
|---|---|
| **Migrations** | Versioned. Run `npm run db:run` before starting the application. |
| **Event delivery** | Domain events are written to `outbox_events` in the same transaction as their state changes. The in-process Outbox Relay publishes them through the existing Nest event bus. Delivery is at least once, not exactly once. |
| **Retries** | Retryable failures use capped exponential backoff with jitter. Permanent failures go directly to dead-letter state; retryable failures do so after the configured attempt limit. Failed attempts and their errors are retained. |
| **Ordering** | The database allocates a monotonically increasing sequence per aggregate. Relay workers may process different aggregates concurrently, but cannot claim a later event until every earlier event for that aggregate has been delivered. |
| **Consumer idempotency** | `processed_events` uniquely scopes a claim to `(event_id, event_name, handler_name)`. Inbox insertion and consumer writes occur in one transaction for Orders, Inventory and Engagement consumers. Existing business constraints also protect wallet and shipment operations. |
| **Poison messages** | A dead-lettered event remains in `outbox_events`, including its payload and identity. `outbox_event_attempts` preserves per-attempt status, timestamps and errors. The failure is logged and can be sent to an optional alert integration. |
| **Aggregate blocking** | Every dead-letter event blocks later events for the same aggregate. `aggregate_event_blocks` stores the blocking event and reason. No timer clears the block. |
| **Recovery** | Call `EventBusService.replayDeadLetter` with the event ID/name, a unique recovery ID, a reason and the operator identity. Recovery requeues the original row at its original sequence and removes only its own block; the normal relay retries it. A repeated recovery ID is idempotent. |
| **Payment vs. expiration** | They compete through row-locked state transitions. A payment must claim an order before charging its wallet. |
| **Stale claims** | A stale `PAYMENT_PROCESSING` claim is recovered after its two-minute lease, and late payments are compensated. |
| **Atomic debits** | Payment debits and their outcome events are committed atomically. |
| **Health endpoint** | `GET /health` checks PostgreSQL and Redis and returns HTTP `503` if either is down. |
| **Logging** | JSON logs. Event-delivery records include `eventId`, `eventName` and `orderId` when available. |
| **Queue retries** | BullMQ expiration jobs retry with backoff; failed jobs are retained (up to 100 per queue). |

### Transactional Outbox and Event Delivery

Business transactions append domain events to PostgreSQL instead of relying on an in-memory publish. The relay claims rows using a database lease and lock token, awaits all registered event listeners, and then records success or failure. A crash after a listener commits but before the delivery acknowledgement can cause redelivery; consumers must therefore be idempotent.

```mermaid
flowchart LR
    A[Business transaction] -->|state + event| O[(outbox_events)]
    O --> R[Outbox Relay]
    R -->|ordered, leased delivery| C[In-process event consumers]
    C -->|same transaction| I[(processed_events Inbox)]
    C -->|failure| B{Retryable?}
    B -->|yes, attempts remain| O
    B -->|no or exhausted| D[Dead-letter state]
    D --> G[(aggregate_event_blocks)]
    G -. blocks later events .-> R
    D -->|explicit recovery + same sequence| O
```

#### Creation, publication and consumption order

- **Creation order:** `appendOutboxEvent` allocates a sequence while holding the aggregate's row lock in `aggregate_event_sequences`. Events with an `orderId` use `order:<id>`; an explicit `aggregateId` takes precedence. Events without either use an event-specific aggregate and are not ordered with other events.
- **Publication order:** a relay claim is conditional on there being no earlier undelivered sequence for that aggregate. A dead-letter event remains undelivered and its persistent block prevents later claims. The conditional PostgreSQL update and lock token coordinate competing workers.
- **Consumption order:** the relay waits for the event's registered listeners before marking it delivered, so the next sequence is not eligible until those listeners finish. This is ordering through this relay and event bus; it is not a global transaction spanning independent external systems.

The Inbox primary key is `(event_id, event_name, handler_name)`: event identity is not conflated with an operation's separate business idempotency key. For example, wallet funding, payment debits and order creation have their own request/ledger idempotency constraints. PostgreSQL uniqueness makes concurrent duplicate claims safe. If the consumer transaction fails, its Inbox claim rolls back with its business writes.

#### Retry, poison events and recovery

The relay defaults to 12 attempts, a 1-second base delay, a 60-second delay cap, 1-second non-negative jitter, a 1-second polling interval and a 5-minute claim lease. Override these with `EVENT_OUTBOX_MAX_ATTEMPTS`, `EVENT_OUTBOX_BASE_DELAY_MS`, `EVENT_OUTBOX_MAX_DELAY_MS`, `EVENT_OUTBOX_JITTER_MS`, `EVENT_OUTBOX_POLL_INTERVAL_MS` and `EVENT_OUTBOX_LEASE_MS`. Values are validated at startup; jitter may be set to `0`.

An explicit `PermanentEventDeliveryError`, a 4xx Nest HTTP exception, an unregistered event, and PostgreSQL errors in SQLSTATE classes `22`, `23` or `42` are treated as permanent. Connection, transaction, resource and unknown errors are retried unless they exhaust the configured attempt count. A dead-letter transition retains the event row and records the error and attempt outcome; structured logs include event, aggregate, sequence and retry context. Implement `EventDeliveryAlert` and provide it under `EVENT_DELIVERY_ALERT` to integrate external alerting; no monitoring dependency is required.

The blocking policy is deliberately conservative: **any** dead-lettered event blocks its aggregate because the relay cannot infer whether a later event depends on it. Other aggregates continue. Operators must fix the underlying cause, then explicitly invoke `replayDeadLetter`; retry timer expiry never unblocks a stream. Recovery records the operator, reason and unique recovery ID, requeues the same event identity and sequence, resets only the current retry counter, and unblocks only the block caused by that event. Normal ordering checks remain in force. Replaying a previously processed event is safe for consumers that use the Inbox or an equivalent business uniqueness constraint.

#### Delivery tables

| Table | Responsibility |
|---|---|
| `outbox_events` | Original event ID/name/payload, aggregate ID/sequence, retry count, lease, delivery state and current error. Delivered and dead-letter rows are retained. |
| `aggregate_event_sequences` | Transactionally allocated high-water mark for each aggregate stream. |
| `outbox_event_attempts` | Attempt start/finish, outcome, error classification and scheduled retry timestamp, including lease expiry/loss. |
| `aggregate_event_blocks` | Persistent block history, blocking Outbox row, reason and explicit recovery transition. |
| `outbox_recovery_attempts` | Idempotent recovery requests, operator/reason and outcome. |
| `processed_events` | Consumer Inbox claims, unique by event ID, event name and consumer identity. Retain these rows for as long as a corresponding event could be replayed. |

The migration backfills aggregate IDs and deterministic sequence numbers for existing Outbox rows using their creation timestamp and row ID. Exact historical ordering cannot be reconstructed if timestamps tie. The prior schema also did not retain per-attempt details, so attempt-by-attempt history begins after this migration. No automatic Outbox or Inbox retention job is configured; deleting Inbox rows can make a later replay apply effects again.

## Testing

```bash
# unit tests
npm run test

# e2e tests
npm run test:e2e

# test coverage
npm run test:cov
```

The inventory concurrency, Orders persistence, workflow and event-delivery integration tests run when `CATALOG_TEST_DATABASE_URL` points to a **disposable** PostgreSQL database. Each test creates and removes a uniquely named temporary schema. The event-delivery integration tests exercise PostgreSQL uniqueness, concurrent relay claims, aggregate ordering, retries, dead-letter blocking and explicit recovery.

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
