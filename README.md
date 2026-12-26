# CareSync — Server

Express API for **CareSync**, a telehealth and specialist care booking platform. It owns the
doctors, slots, appointments, payments and analytics, and it is the only place where a role is
trusted.

**Live site:** https://caresync-client-gold.vercel.app
**Live API:** https://caresync-server-sigma.vercel.app
**Client repository:** https://github.com/msshahriar18/caresync-client

## Test credentials

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@caresync.com | Admin@1234 |
| Doctor | tanvir.cardio@caresync.com | Doctor@1234 |
| Patient | patient@caresync.com | Patient@1234 |

## Local setup

```bash
git clone https://github.com/msshahriar18/caresync-server.git
cd caresync-server
npm install
cp .env.example .env
npm run dev
```

The server runs on http://localhost:5001 and every route sits under `/api`.

### Scripts

```bash
npm run make-admin -- admin@caresync.com   # promote an existing account to admin
npm run seed                               # create the demo doctors, patient and their slots
```

The seed script creates its accounts through the client sign up api, so start the client first.

## Environment variables

| Variable | What it is for |
| --- | --- |
| `MONGODB_URI`, `DB_NAME` | MongoDB Atlas connection, the same database the client uses |
| `JWT_SECRET` | must be identical to the client, the client signs and the server verifies |
| `CLIENT_URL` | CORS whitelist and where payment callbacks redirect back to |
| `SERVER_URL` | used to build the SSLCommerz callback urls |
| `SSLZ_STORE_ID`, `SSLZ_STORE_PASS`, `SSLZ_IS_LIVE` | SSLCommerz sandbox credentials |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | AI assistant, it falls back to offline triage without a key |

## Authentication

The client signs a one hour JWT with the shared secret and sends it as a bearer token.
`verifyToken` verifies the signature, then loads the user from the database, because the role and
the blocked flag are trusted from the database and never from the token. `verifyRole("admin")`
guards the rest.

| Case | Response |
| --- | --- |
| No token | 401 |
| Expired or invalid token | 401 |
| Blocked account | 403 |
| Wrong role | 403 |

## API

### Public

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/doctors` | search, department, city, minFee, maxFee, sort, page, limit |
| GET | `/api/doctors/featured` | six top rated verified doctors |
| GET | `/api/doctors/:id` | 400 for an invalid id, 404 when not approved |
| GET | `/api/doctors/:id/slots` | open slots from today onwards |
| GET | `/api/doctors/:id/reviews` | latest patient reviews |
| GET | `/api/departments` | departments with a live doctor count |
| POST | `/api/tickets` | contact form and support tickets |

### Patient

| Method | Route | Notes |
| --- | --- | --- |
| POST | `/api/appointments` | books a slot, rejects a time that is already confirmed |
| GET | `/api/appointments/my` | own appointments with the doctor joined |
| PATCH | `/api/appointments/:id/cancel` | atomic, 409 if it can no longer be cancelled |
| POST | `/api/reviews` | one review per completed appointment |
| POST | `/api/payments/init` | opens an SSLCommerz session |
| GET | `/api/payments/status/:tranId` | read only status for the success page |
| GET | `/api/payments/my` | payment history |
| GET POST DELETE | `/api/wishlist` | saved specialists |

### Doctor (operator)

| Method | Route | Notes |
| --- | --- | --- |
| GET POST | `/api/operator/profile` | create or update the doctor profile |
| GET POST PATCH DELETE | `/api/slots` | schedule management, overlapping times rejected |
| GET | `/api/appointments/queue` | patient queue with symptom notes |
| PATCH | `/api/appointments/:id/status` | confirmed to in-progress to completed |
| PATCH | `/api/appointments/:id/attendance` | mark attendance |
| POST | `/api/appointments/:id/prescription` | prescription and consultation note |
| GET | `/api/analytics/operator` | revenue, monthly volume and average rating |

### Admin

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/admin/doctors` | filter by verification status, search |
| PATCH | `/api/admin/doctors/:id/verify` | approve, reject or send back to pending |
| PATCH | `/api/admin/doctors/:id/badge` | turn the verified badge on or off |
| PATCH | `/api/admin/doctors/:id/suspend` | suspend or reactivate a doctor |
| GET | `/api/admin/users` | search and filter by role or blocked state |
| PATCH | `/api/admin/users/:id/block` | blocking also deletes that user's sessions |
| PATCH | `/api/admin/users/:id/role` | change a role |
| POST PATCH DELETE | `/api/admin/departments` | manage the department list |
| GET | `/api/admin/appointments` | every booking |
| GET | `/api/admin/transactions` | read only, there is no endpoint that edits a payment |
| GET | `/api/analytics/admin` | revenue, users, active appointments, top specialties |

### Payment callbacks

`POST /api/payments/success`, `/fail`, `/cancel` and `/ipn` are called by SSLCommerz. Every one of
them goes through the same handler, which validates the payment with the gateway validator api
before anything is marked paid, and is safe to receive twice.

## The four technical challenges

1. **Aggregation pipeline** — `GET /api/analytics/operator` uses `$match`, `$group` and `$project`
   to produce total revenue, monthly appointment volume and the average patient rating.
2. **Slot collision and double booking** — slots carry a unique index on
   `{doctorId, date, startTime}` and a new slot is rejected when it overlaps an existing one.
   Before a booking is created the server checks that the same doctor, date and time is not
   already confirmed, then holds the slot with an atomic `findOneAndUpdate`.
3. **Role based token middleware** — `verifyToken` and `verifyRole` protect `/api/appointments`,
   `/api/slots`, `/api/analytics/*` and every `/api/admin/*` route with 401 and 403 responses.
4. **Compound query, pagination and filtering** — `GET /api/doctors` combines department, city and
   fee filters with a multi word search, sorting and server side `$skip` and `$limit`, and returns
   the page, the total and the page count.

## Project structure

```
index.js              app, cors, parsers, routes, error handler
db.js                 cached client, collections, indexes, default departments
middlewares/auth.js   verifyToken, verifyRole
middlewares/error.js  ApiError, asyncHandler, notFound, errorHandler
lib/booking.js        slot holds and releases
lib/sslcommerz.js     gateway session and validation
lib/ai.js             gemini call with an offline triage fallback
routes/               doctors, slots, appointments, reviews, users, admin, analytics, payments, ai, misc
scripts/              make-admin, seed-doctors
```
