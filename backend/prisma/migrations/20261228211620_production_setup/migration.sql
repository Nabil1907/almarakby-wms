-- Production stages (مراحل التشغيل), phase 1: the seven stages and their steps, machines, craftsmen, who is on which
-- machine, and the supervisor of each stage. The stages and steps themselves come from the bootstrap seed.

CREATE TYPE "production_part" AS ENUM ('JACKET', 'TROUSERS');

CREATE TYPE "workstation_kind" AS ENUM ('MACHINE', 'TABLE', 'IRON');

ALTER TABLE "item_bases" ADD COLUMN     "production_parts" "production_part"[] DEFAULT ARRAY['JACKET', 'TROUSERS']::"production_part"[];

CREATE TABLE "production_stages" (
    "id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "late_after_days" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "production_stages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "production_steps" (
    "id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "part" "production_part" NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "production_steps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workstations" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "workstation_kind" NOT NULL,
    "step_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workstations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workers" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workstation_assignments" (
    "id" UUID NOT NULL,
    "workstation_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "from_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "to_at" TIMESTAMPTZ(6),
    "created_by_id" UUID NOT NULL,
    "closed_by_id" UUID,

    CONSTRAINT "workstation_assignments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stage_supervisors" (
    "id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stage_supervisors_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "production_stages_no_key" ON "production_stages"("no");
CREATE UNIQUE INDEX "production_stages_code_key" ON "production_stages"("code");
CREATE INDEX "production_steps_stage_id_part_sort_order_idx" ON "production_steps"("stage_id", "part", "sort_order");
CREATE INDEX "production_steps_created_by_id_idx" ON "production_steps"("created_by_id");
CREATE INDEX "workstations_step_id_idx" ON "workstations"("step_id");
CREATE INDEX "workstations_created_by_id_idx" ON "workstations"("created_by_id");
CREATE UNIQUE INDEX "workstations_factory_id_code_key" ON "workstations"("factory_id", "code");
CREATE INDEX "workers_factory_id_idx" ON "workers"("factory_id");
CREATE INDEX "workers_created_by_id_idx" ON "workers"("created_by_id");
CREATE INDEX "workstation_assignments_workstation_id_from_at_idx" ON "workstation_assignments"("workstation_id", "from_at");
CREATE INDEX "workstation_assignments_worker_id_idx" ON "workstation_assignments"("worker_id");
CREATE INDEX "workstation_assignments_created_by_id_idx" ON "workstation_assignments"("created_by_id");
CREATE INDEX "workstation_assignments_closed_by_id_idx" ON "workstation_assignments"("closed_by_id");
CREATE INDEX "stage_supervisors_factory_id_idx" ON "stage_supervisors"("factory_id");
CREATE INDEX "stage_supervisors_user_id_idx" ON "stage_supervisors"("user_id");
CREATE INDEX "stage_supervisors_created_by_id_idx" ON "stage_supervisors"("created_by_id");
CREATE UNIQUE INDEX "stage_supervisors_stage_id_factory_id_user_id_key" ON "stage_supervisors"("stage_id", "factory_id", "user_id");
ALTER TABLE "production_steps" ADD CONSTRAINT "production_steps_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "production_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_steps" ADD CONSTRAINT "production_steps_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workstations" ADD CONSTRAINT "workstations_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workstations" ADD CONSTRAINT "workstations_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "production_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workstations" ADD CONSTRAINT "workstations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workers" ADD CONSTRAINT "workers_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workers" ADD CONSTRAINT "workers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workstation_assignments" ADD CONSTRAINT "workstation_assignments_workstation_id_fkey" FOREIGN KEY ("workstation_id") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workstation_assignments" ADD CONSTRAINT "workstation_assignments_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workstation_assignments" ADD CONSTRAINT "workstation_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workstation_assignments" ADD CONSTRAINT "workstation_assignments_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stage_supervisors" ADD CONSTRAINT "stage_supervisors_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "production_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stage_supervisors" ADD CONSTRAINT "stage_supervisors_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stage_supervisors" ADD CONSTRAINT "stage_supervisors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stage_supervisors" ADD CONSTRAINT "stage_supervisors_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What Prisma cannot express.
ALTER TABLE "item_bases" ADD CONSTRAINT "item_bases_production_parts_not_empty"
  CHECK ("production_parts" IS NOT NULL AND cardinality("production_parts") > 0);
ALTER TABLE "production_stages" ADD CONSTRAINT "production_stages_no_range" CHECK ("no" BETWEEN 1 AND 7);
ALTER TABLE "production_stages" ADD CONSTRAINT "production_stages_late_after_positive" CHECK ("late_after_days" > 0);
-- One craftsman on a machine at a time.
CREATE UNIQUE INDEX "workstation_assignments_one_open_key" ON "workstation_assignments"("workstation_id") WHERE "to_at" IS NULL;
ALTER TABLE "workstation_assignments" ADD CONSTRAINT "workstation_assignments_order" CHECK ("to_at" IS NULL OR "to_at" >= "from_at");
-- Two active craftsmen of one factory cannot share a name: the pickers show nothing else.
CREATE UNIQUE INDEX "workers_active_name_key" ON "workers"("factory_id", "name") WHERE "is_active";
