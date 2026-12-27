export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  password_hash TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS profiles (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diet TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens TEXT[] NOT NULL DEFAULT '{}', budget INT NOT NULL DEFAULT 500 CHECK (budget > 0),
  city TEXT NOT NULL, address TEXT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('session','mcp','genie')), expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, cuisine TEXT NOT NULL, description TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, rating DOUBLE PRECISION NOT NULL,
  open_hours TEXT NOT NULL, is_open BOOLEAN NOT NULL, price_band INT NOT NULL);
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id), name TEXT NOT NULL,
  veg_type TEXT NOT NULL, jain_friendly BOOLEAN NOT NULL, spice_level INT NOT NULL, allergens TEXT[] NOT NULL,
  price INT NOT NULL, prep_minutes INT NOT NULL, rating DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS carts (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id), share_code TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS cart_items (
  id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id), quantity INT NOT NULL CHECK (quantity > 0),
  for_name TEXT NOT NULL DEFAULT '', for_diet TEXT, for_allergens TEXT[],
  UNIQUE (user_id, dish_id, for_name));
CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash TEXT NOT NULL, total INT NOT NULL, constraints JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id), total INT NOT NULL, status TEXT NOT NULL,
  address TEXT NOT NULL, eta_minutes INT NOT NULL, confirmation_id TEXT UNIQUE NOT NULL,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, dish_id TEXT NOT NULL,
  name TEXT NOT NULL, price INT NOT NULL, quantity INT NOT NULL, for_name TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS order_events (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, status TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, content TEXT NOT NULL, meta JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS chat_state (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, state JSONB NOT NULL);
`;
