CREATE SCHEMA expense;

CREATE TABLE expense.ledgers (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE expense.wallets (
    user_id uuid NOT NULL REFERENCES expense.ledgers(user_id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    position bigint GENERATED ALWAYS AS IDENTITY,
    kind text NOT NULL CHECK (kind IN ('cash', 'bank', 'ewallet')),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
    opening_balance bigint NOT NULL DEFAULT 0 CHECK (opening_balance BETWEEN 0 AND 9007199254740991),
    PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX wallet_names ON expense.wallets (user_id, lower(name));

CREATE TABLE expense.categories (
    user_id uuid NOT NULL REFERENCES expense.ledgers(user_id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    position bigint GENERATED ALWAYS AS IDENTITY,
    kind text NOT NULL CHECK (kind IN ('income', 'expense')),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
    color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, id, kind)
);
CREATE UNIQUE INDEX category_names ON expense.categories (user_id, kind, lower(name));

-- One transfer row represents both legs. Every reference includes the owner.
CREATE TABLE expense.transactions (
    user_id uuid NOT NULL REFERENCES expense.ledgers(user_id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    position bigint GENERATED ALWAYS AS IDENTITY,
    kind text NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
    wallet_id uuid NOT NULL,
    to_wallet_id uuid,
    category_id uuid,
    booked_on date NOT NULL CHECK (booked_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
    note text NOT NULL CHECK (length(note) <= 280),
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, wallet_id) REFERENCES expense.wallets(user_id, id),
    FOREIGN KEY (user_id, to_wallet_id) REFERENCES expense.wallets(user_id, id),
    FOREIGN KEY (user_id, category_id, kind) REFERENCES expense.categories(user_id, id, kind),
    CHECK (CASE WHEN kind = 'transfer' THEN
        to_wallet_id IS NOT NULL AND wallet_id <> to_wallet_id AND category_id IS NULL
    ELSE to_wallet_id IS NULL AND category_id IS NOT NULL END)
);
CREATE INDEX transactions_by_date ON expense.transactions (user_id, booked_on DESC, position DESC);

CREATE TABLE expense.budgets (
    user_id uuid NOT NULL REFERENCES expense.ledgers(user_id) ON DELETE CASCADE,
    category_id uuid NOT NULL,
    kind text NOT NULL DEFAULT 'expense' CHECK (kind = 'expense'),
    month date NOT NULL CHECK (month BETWEEN DATE '0001-01-01' AND DATE '9999-12-01' AND EXTRACT(DAY FROM month) = 1),
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
    PRIMARY KEY (user_id, month, category_id),
    FOREIGN KEY (user_id, category_id, kind) REFERENCES expense.categories(user_id, id, kind)
);
