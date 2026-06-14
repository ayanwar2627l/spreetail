# Spreetail – Shared Expenses App

A web application for splitting and tracking shared expenses among flatmates.
Built with Node.js, Express, PostgreSQL (via Knex.js), and vanilla HTML/CSS/JS.

---

## Prerequisites

- Node.js v18+
- PostgreSQL (local or a cloud service like Railway/Render)

---

## Local Setup

### 1. Clone & install dependencies
```bash
git clone https://github.com/YOUR_USERNAME/spreetail.git
cd spreetail
npm install
```

### 2. Configure environment variables
```bash
cp .env.example .env
```
Edit `.env` and set:
- `DATABASE_URL` — your PostgreSQL connection string
- `SESSION_SECRET` — any random string (e.g. `openssl rand -hex 32`)

### 3. Run database migrations
```bash
npx knex migrate:latest
```

### 4. Start the development server
```bash
node index.js
```
Visit [http://localhost:3000](http://localhost:3000)

---

## Importing the Sample CSV

1. Register an account and create a group
2. Add all flatmates as group members (with their correct join dates)
3. Go to the **Import CSV** tab
4. Upload `expenses_export.csv`
5. Review the anomaly report that appears

---

## Deployment (Railway)

1. Create a new project at [railway.app](https://railway.app)
2. Add a **PostgreSQL** plugin — Railway injects `DATABASE_URL` automatically
3. Connect your GitHub repo
4. Set environment variables: `SESSION_SECRET`, `NODE_ENV=production`
5. Set the start command to: `node index.js`
6. Run migrations via the Railway shell: `npx knex migrate:latest`

---

## AI Tools Used

- **Antigravity (Google DeepMind)** — primary development assistant
  - Generated database schema, route logic, CSV importer, and frontend code
  - All generated code was reviewed and understood before inclusion

See `AI_USAGE.md` for detailed prompt log.
