CREATE TABLE IF NOT EXISTS geography_state (
  code text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  normalized_name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO geography_state(code,name,normalized_name) VALUES
  ('abia','Abia','abia'),
  ('adamawa','Adamawa','adamawa'),
  ('akwa-ibom','Akwa Ibom','akwa ibom'),
  ('anambra','Anambra','anambra'),
  ('bauchi','Bauchi','bauchi'),
  ('bayelsa','Bayelsa','bayelsa'),
  ('benue','Benue','benue'),
  ('borno','Borno','borno'),
  ('cross-river','Cross River','cross river'),
  ('delta','Delta','delta'),
  ('ebonyi','Ebonyi','ebonyi'),
  ('edo','Edo','edo'),
  ('ekiti','Ekiti','ekiti'),
  ('enugu','Enugu','enugu'),
  ('fct','FCT','fct'),
  ('gombe','Gombe','gombe'),
  ('imo','Imo','imo'),
  ('jigawa','Jigawa','jigawa'),
  ('kaduna','Kaduna','kaduna'),
  ('kano','Kano','kano'),
  ('katsina','Katsina','katsina'),
  ('kebbi','Kebbi','kebbi'),
  ('kogi','Kogi','kogi'),
  ('kwara','Kwara','kwara'),
  ('lagos','Lagos','lagos'),
  ('nasarawa','Nasarawa','nasarawa'),
  ('niger','Niger','niger'),
  ('ogun','Ogun','ogun'),
  ('ondo','Ondo','ondo'),
  ('osun','Osun','osun'),
  ('oyo','Oyo','oyo'),
  ('plateau','Plateau','plateau'),
  ('rivers','Rivers','rivers'),
  ('sokoto','Sokoto','sokoto'),
  ('taraba','Taraba','taraba'),
  ('yobe','Yobe','yobe'),
  ('zamfara','Zamfara','zamfara')
ON CONFLICT(code) DO UPDATE SET
  name=excluded.name,normalized_name=excluded.normalized_name,updated_at=now();

CREATE TABLE IF NOT EXISTS geography_city (
  id text PRIMARY KEY,
  state_code text NOT NULL REFERENCES geography_state(code),
  name text NOT NULL,
  normalized_name text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  latitude double precision,
  longitude double precision,
  is_remote boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS geography_city_state_name
  ON geography_city(state_code,normalized_name);
CREATE INDEX IF NOT EXISTS geography_city_active
  ON geography_city(state_code,active,name);

INSERT INTO geography_city(id,state_code,name,normalized_name,aliases) VALUES
  ('abia-umuahia','abia','Umuahia','umuahia','[]'),
  ('adamawa-yola','adamawa','Yola','yola','[]'),
  ('akwa-ibom-uyo','akwa-ibom','Uyo','uyo','[]'),
  ('anambra-awka','anambra','Awka','awka','[]'),
  ('bauchi-bauchi','bauchi','Bauchi','bauchi','[]'),
  ('bayelsa-yenagoa','bayelsa','Yenagoa','yenagoa','[]'),
  ('benue-makurdi','benue','Makurdi','makurdi','[]'),
  ('borno-maiduguri','borno','Maiduguri','maiduguri','[]'),
  ('cross-river-calabar','cross-river','Calabar','calabar','[]'),
  ('delta-asaba','delta','Asaba','asaba','[]'),
  ('ebonyi-abakaliki','ebonyi','Abakaliki','abakaliki','[]'),
  ('edo-benin-city','edo','Benin City','benin city','["benin"]'),
  ('ekiti-ado-ekiti','ekiti','Ado-Ekiti','ado ekiti','["ado ekiti"]'),
  ('enugu-enugu','enugu','Enugu','enugu','[]'),
  ('fct-abuja','fct','Abuja','abuja','["abuja municipal"]'),
  ('gombe-gombe','gombe','Gombe','gombe','[]'),
  ('imo-owerri','imo','Owerri','owerri','[]'),
  ('jigawa-dutse','jigawa','Dutse','dutse','[]'),
  ('kaduna-kaduna','kaduna','Kaduna','kaduna','[]'),
  ('kano-kano','kano','Kano','kano','[]'),
  ('katsina-katsina','katsina','Katsina','katsina','[]'),
  ('kebbi-birnin-kebbi','kebbi','Birnin Kebbi','birnin kebbi','[]'),
  ('kogi-lokoja','kogi','Lokoja','lokoja','[]'),
  ('kwara-ilorin','kwara','Ilorin','ilorin','[]'),
  ('lagos-ikeja','lagos','Ikeja','ikeja','["ikeja gra"]'),
  ('lagos-lagos','lagos','Lagos','lagos','["lagos island","lagos city"]'),
  ('nasarawa-lafia','nasarawa','Lafia','lafia','[]'),
  ('niger-minna','niger','Minna','minna','[]'),
  ('ogun-abeokuta','ogun','Abeokuta','abeokuta','[]'),
  ('ondo-akure','ondo','Akure','akure','[]'),
  ('osun-osogbo','osun','Osogbo','osogbo','["oshogbo"]'),
  ('oyo-ibadan','oyo','Ibadan','ibadan','[]'),
  ('plateau-jos','plateau','Jos','jos','[]'),
  ('rivers-port-harcourt','rivers','Port Harcourt','port harcourt','["port-harcourt"]'),
  ('sokoto-sokoto','sokoto','Sokoto','sokoto','[]'),
  ('taraba-jalingo','taraba','Jalingo','jalingo','[]'),
  ('yobe-damaturu','yobe','Damaturu','damaturu','[]'),
  ('zamfara-gusau','zamfara','Gusau','gusau','[]')
ON CONFLICT(id) DO UPDATE SET
  state_code=excluded.state_code,name=excluded.name,
  normalized_name=excluded.normalized_name,aliases=excluded.aliases,updated_at=now();

ALTER TABLE vendor_fulfillment_location
  ADD COLUMN IF NOT EXISTS state_code text REFERENCES geography_state(code);
ALTER TABLE vendor_fulfillment_location
  ADD COLUMN IF NOT EXISTS city_id text REFERENCES geography_city(id);

UPDATE vendor_fulfillment_location location
SET state_code=state.code
FROM geography_state state
WHERE location.state_code IS NULL
  AND lower(regexp_replace(location.state,'[^a-zA-Z0-9]+',' ','g'))=state.normalized_name;

UPDATE vendor_fulfillment_location location
SET city_id=city.id
FROM geography_city city
WHERE location.city_id IS NULL
  AND location.state_code=city.state_code
  AND lower(regexp_replace(location.city,'[^a-zA-Z0-9]+',' ','g'))=city.normalized_name;

CREATE TABLE IF NOT EXISTS delivery_rate_card (
  id text PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  scope text NOT NULL CHECK(scope IN ('global','vendor','fulfillment_location')),
  vendor_id text,
  fulfillment_location_id text,
  currency text NOT NULL DEFAULT 'NGN' CHECK(currency='NGN'),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  effective_from timestamptz,
  effective_until timestamptz,
  source text NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','spreadsheet','inherited','migration')),
  created_by text NOT NULL,
  approved_by text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from),
  CHECK(
    (scope='global' AND vendor_id IS NULL AND fulfillment_location_id IS NULL) OR
    (scope='vendor' AND vendor_id IS NOT NULL AND fulfillment_location_id IS NULL) OR
    (scope='fulfillment_location' AND vendor_id IS NOT NULL AND fulfillment_location_id IS NOT NULL)
  ),
  UNIQUE(code,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_rate_card_one_published_scope
  ON delivery_rate_card(
    scope,COALESCE(vendor_id,''),COALESCE(fulfillment_location_id,'')
  ) WHERE status='published';
CREATE INDEX IF NOT EXISTS delivery_rate_card_lookup
  ON delivery_rate_card(status,scope,vendor_id,fulfillment_location_id);

CREATE TABLE IF NOT EXISTS delivery_route_rate (
  id text PRIMARY KEY,
  rate_card_id text NOT NULL REFERENCES delivery_rate_card(id) ON DELETE CASCADE,
  origin_state_code text REFERENCES geography_state(code),
  origin_city_id text REFERENCES geography_city(id),
  destination_state_code text NOT NULL REFERENCES geography_state(code),
  destination_city_id text REFERENCES geography_city(id),
  service_level text NOT NULL DEFAULT 'standard',
  shipping_class text NOT NULL DEFAULT 'standard',
  pricing_mode text NOT NULL DEFAULT 'flat' CHECK(pricing_mode IN ('flat','formula')),
  vendor_cost_kobo bigint NOT NULL DEFAULT 0 CHECK(vendor_cost_kobo >= 0),
  customer_fee_kobo bigint NOT NULL CHECK(customer_fee_kobo >= 0),
  base_fee_kobo bigint NOT NULL DEFAULT 0 CHECK(base_fee_kobo >= 0),
  included_weight_grams integer NOT NULL DEFAULT 0 CHECK(included_weight_grams >= 0),
  additional_kg_fee_kobo bigint NOT NULL DEFAULT 0 CHECK(additional_kg_fee_kobo >= 0),
  minimum_fee_kobo bigint CHECK(minimum_fee_kobo IS NULL OR minimum_fee_kobo >= 0),
  maximum_fee_kobo bigint CHECK(maximum_fee_kobo IS NULL OR maximum_fee_kobo >= 0),
  remote_surcharge_kobo bigint NOT NULL DEFAULT 0 CHECK(remote_surcharge_kobo >= 0),
  transit_days_min integer NOT NULL CHECK(transit_days_min >= 0),
  transit_days_max integer NOT NULL CHECK(transit_days_max >= transit_days_min),
  active boolean NOT NULL DEFAULT true,
  effective_from timestamptz,
  effective_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(maximum_fee_kobo IS NULL OR minimum_fee_kobo IS NULL OR maximum_fee_kobo >= minimum_fee_kobo),
  CHECK(effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_route_rate_unique
  ON delivery_route_rate(
    rate_card_id,
    COALESCE(origin_state_code,''),COALESCE(origin_city_id,''),
    destination_state_code,COALESCE(destination_city_id,''),
    service_level,shipping_class
  );
CREATE INDEX IF NOT EXISTS delivery_route_rate_destination
  ON delivery_route_rate(destination_state_code,destination_city_id,active);
CREATE INDEX IF NOT EXISTS delivery_route_rate_card
  ON delivery_route_rate(rate_card_id,active);

CREATE TABLE IF NOT EXISTS delivery_rate_import (
  id text PRIMARY KEY,
  file_name text NOT NULL,
  file_key text,
  file_hash text NOT NULL,
  uploaded_by text NOT NULL,
  mode text NOT NULL CHECK(mode IN ('merge','replace')),
  rate_card_id text REFERENCES delivery_rate_card(id),
  rows_received integer NOT NULL DEFAULT 0,
  rows_accepted integer NOT NULL DEFAULT 0,
  rows_rejected integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK(status IN ('previewed','applied','failed','rolled_back')),
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  previous_card_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_rate_import_deduplicate
  ON delivery_rate_import(file_hash,uploaded_by,status)
  WHERE status IN ('previewed','applied');

CREATE TABLE IF NOT EXISTS delivery_quote (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  address_snapshot jsonb NOT NULL,
  cart_hash text NOT NULL,
  currency text NOT NULL DEFAULT 'NGN',
  subtotal_kobo bigint NOT NULL CHECK(subtotal_kobo >= 0),
  delivery_total_kobo bigint NOT NULL CHECK(delivery_total_kobo >= 0),
  discount_kobo bigint NOT NULL CHECK(discount_kobo >= 0),
  grand_total_kobo bigint NOT NULL CHECK(grand_total_kobo >= 0),
  rate_card_versions jsonb NOT NULL DEFAULT '[]'::jsonb,
  shipments jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','expired','cancelled')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS delivery_quote_owner_active
  ON delivery_quote(owner_id,status,expires_at DESC);
