// Class 12 chapter/topic lists for the picker. Free-text chapters can always be added.
// These follow the NCERT rationalised syllabus headings; the agent verifies against
// the official board syllabus for the selected board at generation time.
export const SUBJECT_CHAPTERS = {
  'Physics': [
    'Electric Charges and Fields', 'Electrostatic Potential and Capacitance', 'Current Electricity',
    'Moving Charges and Magnetism', 'Magnetism and Matter', 'Electromagnetic Induction', 'Alternating Current',
    'Electromagnetic Waves', 'Ray Optics and Optical Instruments', 'Wave Optics',
    'Dual Nature of Radiation and Matter', 'Atoms', 'Nuclei', 'Semiconductor Electronics',
  ],
  'Chemistry': [
    'Solutions', 'Electrochemistry', 'Chemical Kinetics', 'The p-Block Elements', 'The d- and f-Block Elements',
    'Coordination Compounds', 'Haloalkanes and Haloarenes', 'Alcohols, Phenols and Ethers',
    'Aldehydes, Ketones and Carboxylic Acids', 'Organic Compounds Containing Nitrogen', 'Biomolecules',
    'Principles Related to Practical Chemistry',
  ],
  'Mathematics': [
    'Relations and Functions', 'Inverse Trigonometric Functions', 'Matrices', 'Determinants',
    'Continuity and Differentiability', 'Application of Derivatives', 'Integrals', 'Application of Integrals',
    'Differential Equations', 'Vector Algebra', 'Three Dimensional Geometry', 'Linear Programming', 'Probability',
  ],
  'English': [
    'Reading Comprehension', 'Notice / Letter / Report Writing', 'Analytical Paragraph',
    'Flamingo Prose', 'Flamingo Poetry', 'Vistas Supplementary', 'Literature Extract Questions',
  ],
  'Computer Science': [
    'Python Revision & Functions', 'File Handling', 'Data Structures (Stack)', 'Database Concepts & SQL',
    'Computer Networks', 'Boolean Algebra', 'Cyber Safety & Practical File',
  ],
};

export const QUESTION_TYPES = ['MCQ', 'Assertion-Reason', 'Very Short', 'Short', 'Long', 'Case-Based', 'Numerical', 'Code'];
export const SUBJECT_TYPES = {
  'Physics': ['MCQ', 'Assertion-Reason', 'Very Short', 'Short', 'Long', 'Case-Based', 'Numerical'],
  'Chemistry': ['MCQ', 'Assertion-Reason', 'Very Short', 'Short', 'Long', 'Case-Based', 'Numerical'],
  'Mathematics': ['MCQ', 'Assertion-Reason', 'Very Short', 'Short', 'Long', 'Case-Based', 'Numerical'],
  'English': ['MCQ', 'Very Short', 'Short', 'Long', 'Case-Based'],
  'Computer Science': ['MCQ', 'Assertion-Reason', 'Very Short', 'Short', 'Long', 'Case-Based', 'Code'],
};
