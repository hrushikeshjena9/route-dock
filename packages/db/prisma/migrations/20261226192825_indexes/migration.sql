-- One default account per user and provider.
CREATE UNIQUE INDEX "ProviderAccount_one_default" ON "ProviderAccount" ("userId", "providerId") WHERE "isDefault";

-- Fast "contains" search on names and identifiers.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "Model_name_trgm" ON "Model" USING gin ("name" gin_trgm_ops);
CREATE INDEX "Model_providerModelId_trgm" ON "Model" USING gin ("providerModelId" gin_trgm_ops);
