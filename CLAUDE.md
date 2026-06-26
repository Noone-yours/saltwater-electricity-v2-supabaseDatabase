# Saltwater Electricity (iot-app) - Guide for AI Agents

## Project Overview

An IoT monitoring and management dashboard for analyzing and controlling salinity, voltage, and power usage. It consists of a React frontend, a Supabase serverless backend (PostgreSQL & Auth), and ESP32 hardware edge devices.

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, React Router v7, Recharts, Lucide React.
- **Backend**: Supabase (PostgreSQL Database, GoTrue Auth, Realtime).
- **Mobile**: Apache Cordova (Android).
- **Infrastructure**: Vercel (Serverless Functions).
- **Communications**: SendGrid REST API v3.

## Build & Run Commands

- **Development**: `npm run dev`
- **Production Build**: `npm run build`
- **Mobile (Android) Build**: `npm run mobile-android` (Outputs to `../saltwaterelectricity/www`)
- **Linting**: `npm run lint`
- **Unit Testing**: `npm run test` (Vitest)
- **E2E Testing**: `npm run test:e2e` (Playwright)

## Code Style & Architecture

### Layered Architecture (Clean Architecture)

- **UI Layer** (`src/components/`, `src/pages/`, `src/layout/`): Purely presentational. No direct API/DB imports.
- **Context Layer** (`src/context/`): Global state (Auth, UI, Notifications).
- **Hooks Layer** (`src/hooks/`): Functional bridge between UI and Services.
- **Service Layer** (`src/services/`): Exclusive location for Supabase Client and API interactions.
- **Utility Layer** (`src/utils/`): Common logic (logger, RBAC, appError).

### Engineering Standards

- **Logging**: Use `src/utils/logger.js`. Direct `console` methods are prohibited.
- **Error Handling (SUEP)**: All internal errors must be wrapped in a sanitized `appError`. No technical stack traces in UI.
- **RBAC**: Access control must use `src/utils/rbac.js`.
- **State Management**: Use React Context API for global state.
- **Styling**:
  - Use Tailwind CSS utility classes.
  - **8-Point Grid**: All spacing must be multiples of 8px.
  - **Typography**: Space Grotesk for headers, Inter for body.
  - **Page Layout**: `src/pages` components must NOT apply outer padding/margins; this is handled by `MainLayout.jsx`.

### Backend Engineering & Data Governance

- **OOP & Repository Pattern**: All database interactions MUST be encapsulated in Repository classes (e.g., `UserRepository`). Direct DB calls in Hooks or UI are strictly prohibited.
- **Singleton Connection**: Database clients (Supabase) MUST follow the Singleton pattern to prevent connection exhaustion.
- **Database Migration Protocol**: Schema changes must be documented in `.sql` migration files. Manual dashboard edits are permitted for prototyping only; all production changes must be scripted.
- **Modular Monolith Architecture**: Business logic must be grouped into domain-specific repositories to maintain a cohesive monolithic service structure, avoiding fragmented utility files.

## Database & Security Protocols

### Supabase PostgreSQL (Relational Standard)

- **RLS Mandatory**: All tables MUST have Row Level Security (RLS) enabled. No table should be publicly readable or writable.
- **Normalization**: Strict adherence to 3rd Normal Form (3NF). User-device bindings MUST be in the `device_ownership` table.
- **Telemetry Schema**: All telemetry writes must strictly follow the defined SQL schema (e.g., `tds_ppm` and `voltage` as `NUMERIC`).
- **Relational Integrity**: Use Foreign Keys with `ON DELETE CASCADE` to prevent orphaned records.

### Hardware (ESP32) Integration

- **Secure Transport**: Must use `WiFiClientSecure` with TLS 1.3.
- **Command Freshness**: Commands must include `server_timestamp` and be ignored if > 60s old (Replay Defense).
- **Atomic Writes**: Use PostgreSQL transactions or single-row updates to keep telemetry and latest status in sync.

### System Security

- **API Endpoint Masking**: Internal API routes and database structures MUST be hidden from the client. All sensitive operations must be routed through a secure backend layer (Vercel Functions) rather than calling Supabase directly for administrative tasks.
- **Enumeration Prevention (EPP)**: Unauthorized routes (403) must render `NotFound` without changing the URL. Admin routes must be conditionally registered.
- **Critical Mandate**: Direct client-side calls to SendGrid are for DEV only. Production must use backend/Cloud Functions.

## Deployment Targets

- **Web**: Static assets compiled to `/dist`.
- **Android**: Built via `npm run mobile-android` into the sibling directory `../saltwaterelectricity/www` for Cordova wrapping. Asset paths must be relative (`base: "./"`).
