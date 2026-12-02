-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "countryCode" TEXT,
ADD COLUMN     "peppolCanReceive" BOOLEAN,
ADD COLUMN     "peppolCheckedAt" TIMESTAMP(3),
ADD COLUMN     "peppolId" TEXT;

-- CreateTable
CREATE TABLE "e_invoices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceRecordId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "buyerPeppolId" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "xml" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'sending',
    "statusDetail" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "creditsId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "e_invoices_serviceRecordId_idx" ON "e_invoices"("serviceRecordId");

-- CreateIndex
CREATE INDEX "e_invoices_organizationId_status_idx" ON "e_invoices"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoices_organizationId_kind_number_key" ON "e_invoices"("organizationId", "kind", "number");

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_serviceRecordId_fkey" FOREIGN KEY ("serviceRecordId") REFERENCES "service_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_creditsId_fkey" FOREIGN KEY ("creditsId") REFERENCES "e_invoices"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
