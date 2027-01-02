/** What a teacher can post on a course page, apart from assignments. Kept apart from the parser so that the upload check stays small. */
export const MATERIAL_TYPES = ['resource', 'folder', 'url', 'page', 'book', 'label', 'quiz', 'lesson', 'h5pactivity', 'hvp', 'workshop', 'scorm', 'lti'] as const;
