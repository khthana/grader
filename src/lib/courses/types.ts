import type { CourseFeatures } from "./features"
import type { CategorySettings } from "@/lib/graded-quizzes/category"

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
  /** The Graded Quiz Category Score setting (#146). */
  gradedQuizCategory: CategorySettings
  /** The Lab Category Score setting (#163). */
  labCategory: CategorySettings
  /** The Project Category Score setting — Project Milestones (#213). */
  projectCategory: CategorySettings
  createdAt: string
}
