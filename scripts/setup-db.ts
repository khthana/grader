// Applies schema.sql, and on a fresh database (no users yet) seeds an initial
// Admin and a sample course. Idempotent: the schema is re-applied on every run
// (the Compose `migrate` service runs it on each `up`), but a database already
// in use is never re-seeded — a deleted sample course or Admin stays deleted.
// Usage: DATABASE_URL=... npm run db:setup
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { hashPassword } from "../src/lib/password"
import { createUser, findUserByEmail, assignRole } from "../src/lib/users/repository"
import { createCourse, getCourseByKey, assignInstructor } from "../src/lib/courses/repository"
import { seedWeeks, DEFAULT_WEEKS } from "../src/lib/weeks/repository"
import { prepareUniqueStudentIds } from "../src/lib/users/student-id-check"

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@kmitl.ac.th"
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "Password123!"
const ADMIN_NAME = process.env.SEED_ADMIN_NAME ?? "System Admin"

const SEED_COURSE = {
  code: "01076021",
  year: 2567,
  semester: 1,
  nameTh: "โครงสร้างข้อมูลและอัลกอริทึม",
  nameEn: "Data Structures and Algorithms",
  program: "วิศวกรรมคอมพิวเตอร์",
}

async function main() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set")
  }

  const pool = new Pool({ connectionString })
  try {
    const schema = readFileSync(
      fileURLToPath(new URL("../schema.sql", import.meta.url)),
      "utf8"
    )
    // The schema's unique Student ID index can't be added while two Users share
    // one — stop with the list (merge them by hand) rather than fail mid-schema.
    const shared = await prepareUniqueStudentIds(pool)
    if (shared.length > 0) {
      const lines = shared.map(
        (s) => `  ${s.idCode}: ${s.users.map((u) => `${u.email} (id ${u.id})`).join(", ")}`
      )
      throw new Error(
        `Student IDs shared by more than one User — merge them first:\n${lines.join("\n")}`
      )
    }

    await pool.query(schema)
    console.log("✔ schema applied")

    const { rowCount } = await pool.query("SELECT 1 FROM users LIMIT 1")
    if (rowCount) {
      console.log("• database already has users — skipping the seed")
      return
    }

    let admin = await findUserByEmail(pool, ADMIN_EMAIL)
    if (admin) {
      console.log(`• admin already exists: ${ADMIN_EMAIL}`)
    } else {
      admin = await createUser(pool, {
        email: ADMIN_EMAIL,
        name: ADMIN_NAME,
        passwordHash: await hashPassword(ADMIN_PASSWORD),
        firstNameTh: "ผู้ดูแล",
        lastNameTh: "ระบบ",
        idCode: "admin",
      })
      await assignRole(pool, admin.id, "Admin")
      console.log(`✔ seeded admin: ${ADMIN_EMAIL}`)
    }

    // Seed one course and assign the admin to it (idempotent by natural key).
    const key = {
      code: SEED_COURSE.code,
      year: SEED_COURSE.year,
      semester: SEED_COURSE.semester,
    }
    const existing = await getCourseByKey(pool, key)
    if (existing) {
      console.log(`• course already exists: ${SEED_COURSE.code}`)
    } else {
      await createCourse(pool, SEED_COURSE)
      console.log(`✔ seeded course: ${SEED_COURSE.code}`)
    }
    await assignInstructor(pool, key, admin.id)
    await seedWeeks(pool, key)
    console.log(`✔ seeded ${DEFAULT_WEEKS} weeks for course ${SEED_COURSE.code}`)
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
