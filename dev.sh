#!/bin/bash

# Ensure we're running from the root of the project
cd "$(dirname "$0")"

# Function to handle cleanup when the script is stopped
cleanup() {
    echo ""
    echo "🛑 Stopping built-in servers (Backend & Frontend)..."
    kill 0
}

# Catch the SIGINT (Ctrl+C) and SIGTERM signals
trap cleanup SIGINT SIGTERM

if [ ! -f "backend/.env" ] && [ -f "backend/.env.example" ]; then
    echo "📄 Creating backend/.env from backend/.env.example..."
    cp backend/.env.example backend/.env
fi

if [ ! -d "frontend/node_modules" ]; then
    echo "📦 Installing frontend dependencies..."
    if ! (cd frontend && npm ci --legacy-peer-deps); then
        echo "❌ Frontend dependency installation failed! Aborting startup."
        exit 1
    fi
    echo "✅ Frontend dependencies installed."
    echo ""
fi

echo "🔍 Checking database migrations..."
if (cd backend && deno task db:migrate); then
    echo "✅ Database migrations checked and up to date."
    echo ""
else
    echo "❌ Database migration failed! Aborting startup."
    exit 1
fi

USER_COUNT=$(cd backend && deno eval "import { initDB, getDB, closeDB } from './src/db/client.ts'; initDB(); const row = getDB().prepare('SELECT COUNT(*) as count FROM users').get() as { count: number }; closeDB(); console.log(row.count);" 2>/dev/null | tail -n 1 | tr -d '[:space:]')
if [ "$USER_COUNT" = "0" ]; then
    echo "🌱 No users found in database. Seeding development data..."
    if (cd backend && deno task db:seed); then
        echo "✅ Database seeded! Dev login: chef@pantry.app (or headchef) / password123"
        echo ""
    else
        echo "❌ Database seeding failed! Aborting startup."
        exit 1
    fi
fi

echo "🚀 Starting backend (Deno) in background..."
(cd backend && deno task dev) &

echo "🚀 Starting frontend (Angular) in background..."
(cd frontend && npm start) &

echo "✅ Both servers are running in watch mode!"
echo "Press Ctrl+C to terminate both servers."

# Wait for background processes to finish
wait
