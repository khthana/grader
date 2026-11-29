import type { CourseFeatures } from "./features"

export interface CourseKey {
  code: string
  year: number
  semester: number
}

export interface CourseRecord extends CourseKey {
  nameTh: string
  nameEn: string
  program: string | null
  language: string
  features: CourseFeatures
  createdAt: string
}
