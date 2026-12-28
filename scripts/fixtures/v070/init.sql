\set ON_ERROR_STOP on
\getenv writer_password WT_V070_WRITER_PASSWORD
\getenv reader_password WT_V070_READER_PASSWORD
REVOKE CONNECT ON DATABASE fixture_v070 FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE fixture_v070_writer LOGIN PASSWORD :'writer_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
CREATE ROLE fixture_v070_reader LOGIN PASSWORD :'reader_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
ALTER ROLE fixture_v070_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE fixture_v070 TO fixture_v070_writer, fixture_v070_reader;
GRANT USAGE ON SCHEMA public TO fixture_v070_writer, fixture_v070_reader;
CREATE TABLE fixture_products (id text PRIMARY KEY, name text NOT NULL, price integer NOT NULL CHECK(price>0), currency text NOT NULL);
INSERT INTO fixture_products VALUES ('lamp-001','Sample lamp',3200,'RUB');
CREATE TABLE fixture_orders (order_id uuid PRIMARY KEY, client_request_id uuid NOT NULL UNIQUE, product_id text NOT NULL REFERENCES fixture_products(id), quantity integer NOT NULL CHECK(quantity=1), price integer NOT NULL CHECK(price=3200), status text NOT NULL CHECK(status='CREATED'), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE fixture_requests (event_id uuid PRIMARY KEY, channel text NOT NULL CHECK(channel IN ('backend','gateway')), route text NOT NULL CHECK(route IN ('products','orders-create','orders-read')), method text NOT NULL CHECK(method IN ('GET','POST')), status integer NOT NULL CHECK(status BETWEEN 100 AND 599), created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON fixture_products,fixture_orders TO fixture_v070_writer;
GRANT INSERT ON fixture_orders,fixture_requests TO fixture_v070_writer;
GRANT SELECT ON fixture_products,fixture_orders,fixture_requests TO fixture_v070_reader;
