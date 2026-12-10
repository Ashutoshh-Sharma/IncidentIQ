# IncidentIQ

Production Incident Investigation and Correlation Platform (MERN).

See [PROJECT_SPEC.md](./PROJECT_SPEC.md) for the complete architecture, data model, correlation strategy, deterministic root-cause rules, and API specification.

## Monorepo Structure

```text
IncidentIQ/
├── client/             # React + Vite + Tailwind CSS workbench (Module 3)
├── server/             # Node.js + Express + Mongoose backend
│   ├── src/
│   │   ├── config/     # Env validation & MongoDB connection management
│   │   ├── middleware/ # Request ID, Zod validation, centralized error handler
│   │   ├── models/     # Incident & Event Mongoose schemas and indexes
│   │   ├── routes/     # REST routes (/api/health in Module 1)
│   │   ├── validators/ # Reusable Zod schemas and payload/pagination bounds
│   │   ├── app.js      # Express application factory
│   │   └── server.js   # Process entrypoint & graceful shutdown
│   └── tests/          # Jest + Supertest + mongodb-memory-server test suites
├── .env.example
├── PROJECT_SPEC.md
└── package.json
```

## Setup Instructions (Module 1 Foundation)

### Prerequisites
- **Node.js** `>= 20` (tested on `v22.17.1`) and **npm** `>= 10`
- **MongoDB** `>= 6.0` (local `mongod` instance or MongoDB Atlas URI) for running the server directly. Automated tests use `mongodb-memory-server` and require no external database.

### 1. Install Dependencies
```bash
npm --prefix server install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` (in the repository root or `server/.env`) and set `MONGODB_URI`:
```bash
cp .env.example .env
```

Required variables:
- `MONGODB_URI`: MongoDB connection string (e.g., `mongodb://127.0.0.1:27017/incidentiq`)
- `PORT`: HTTP port (default `5000`)
- `NODE_ENV`: `development` | `test` | `production` (default `development`)
- `CORS_ORIGIN`: Allowed frontend origin (default `http://localhost:5173`)
- `JSON_BODY_LIMIT`: Express JSON limit (default `1mb`)

### 3. Run the Backend
```bash
# Production-style start
npm start

# Development auto-reload (Node --watch)
npm run dev
```

Verify health endpoint:
```bash
curl http://localhost:5000/api/health
```

### 4. Run Automated Tests
```bash
npm test
```
