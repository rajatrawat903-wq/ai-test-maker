import { AgentProvider } from './provider.js';

/**
 * Offline mock — clearly labelled in the UI. Lets the whole app be exercised
 * (upload, attempt, MCQ check) before OpenCode is connected. It does NOT
 * pretend its questions/grading are real board material.
 */
export class MockProvider extends AgentProvider {
  constructor() { super('mock'); }
  async checkConnection() {
    return {
      provider: 'mock', reachable: true, apiVersion: null, serverVersion: 'mock',
      specFound: false, endpoints: {}, models: [], defaultModel: null, vision: false,
      authConfigured: false, checkedAt: new Date().toISOString(),
      error: 'MOCK provider active — set AGENT_PROVIDER=opencode to use your local OpenCode agent.',
    };
  }
  async ping() { return { ok: true, message: 'pong (mock)' }; }
  async promptText({ text }) {
    if (/ONLY this JSON/.test(text)) return '{"ok":true,"message":"pong (mock)"}';
    return JSON.stringify({ mock: true, note: 'Mock provider sample.' });
  }
  async analysePerformance(stats) {
    const s = stats?.summary || {};
    return {
      summary: `[Mock] Based on ${s.testsTaken ?? 0} submitted attempt(s) at ${s.overallPercentage ?? '?'}% graded accuracy — sample analysis only.`,
      strengths: ['[Mock] Topics with high accuracy in the data.'],
      risks: (stats?.weakTopics || []).slice(0, 3).map((w) => `[Mock] ${w.topic} (${w.accuracy != null ? Math.round(w.accuracy * 100) : '?'}%).`),
      next_steps: ['[Mock] Practise the weakest topic at Low difficulty.'],
    };
  }
  async transcribeAnswer({ files }) {
    if ((files || []).some((f) => /blur|unreadable/i.test(f.name || '')))
      return { transcription: '', confidence: 0.2, unreadable: true, reason: '[Mock] photo unreadable.' };
    return {
      transcription: '[Mock transcription] C = epsilon0 A/d. With dielectric K fully inserted C = K epsilon0 A/d, so capacitance increases by a factor K.',
      confidence: 0.92, unreadable: false, reason: null,
    };
  }
  async gradeAnswer({ question, transcription }) {
    const max = Number(question.marks);
    const half = Math.round((max / 2) * 2) / 2;
    const scheme = (question.markingScheme || []).map((s) => ({
      step: s.step, marks_max: s.marks,
      marks_awarded: Math.min(s.marks, Math.max(0, half - 0)), // first step(s) up to half
      comment: '[Mock] sample step judgement.',
    }));
    // distribute `half` across steps in order
    let left = half;
    for (const s of scheme) { s.marks_awarded = Math.min(s.marks_max, left); left -= s.marks_awarded; }
    return {
      marks_given: half, step_marks: scheme,
      correct_points: ['[Mock] Formula stated correctly.'],
      missing_points: ['[Mock] Effect of dielectric not explained.'],
      model_answer: String(question.answer || '[Mock] model answer.'),
      tip: '[Mock] Always state how the quantity changes, not just the formula.',
      mistake_type: half >= max ? null : 'incomplete',
      confidence: 0.9,
    };
  }
  /** Sample questions so the whole flow can be tested offline. Labelled honestly. */
  async generateTest(spec, ctx) {
    const topic = spec.chapters?.[0] || 'Core concepts';
    const marks = { 'MCQ': 1, 'Assertion-Reason': 1, 'Very Short': 1, 'Short': 2, 'Long': 5, 'Case-Based': 4, 'Numerical': 3, 'Code': 4 };
    const templates = {
      'MCQ': {
        text: `[Mock sample] Which statement correctly defines a key principle of ${topic} in ${spec.subject}?`,
        options: ['A random unrelated statement', 'The correct principle statement', 'A statement that reverses the principle', 'None of these is related'],
        answer: 'B', scheme: [{ step: 'Correct option', marks: 1, description: 'Option B states the principle correctly.' }],
      },
      'Assertion-Reason': {
        text: `[Mock sample] Assertion (A): A core law of ${topic} always holds. Reason (R): It follows directly from its definition.`,
        options: ['A: Both A and R are true and R explains A', 'B: Both A and R are true but R does not explain A', 'C: A is true, R is false', 'D: A is false, R is true'],
        answer: 'A', scheme: [{ step: 'Correct option', marks: 1, description: 'Option A.' }],
      },
      'Very Short': {
        text: `[Mock sample] Define one key term from ${topic} in ${spec.subject} (one line).`,
        answer: 'A one-line definition (mock sample answer).',
        scheme: [{ step: 'Definition', marks: 1, description: 'Correct one-line definition.' }],
      },
      'Short': {
        text: `[Mock sample] Explain one important application of ${topic} in ${spec.subject}.`,
        answer: 'A short explanation (mock sample answer).',
        scheme: [{ step: 'Explanation', marks: 1, description: 'Main idea.' }, { step: 'Example', marks: 1, description: 'Relevant example.' }],
      },
      'Long': {
        text: `[Mock sample] Discuss ${topic} in ${spec.subject} in detail with examples and a diagram where applicable.`,
        answer: 'A detailed model answer (mock sample).',
        scheme: [{ step: 'Introduction', marks: 1, description: 'Context.' }, { step: 'Body', marks: 3, description: 'Points with examples.' }, { step: 'Conclusion', marks: 1, description: 'Summary.' }],
      },
      'Case-Based': {
        text: `[Mock sample] Case: A student observes a phenomenon related to ${topic}. (a) Identify it. (b) Justify.`,
        answer: '(a) Phenomenon (b) Justification — mock sample.',
        scheme: [{ step: 'Identification', marks: 2, description: 'Correct identification.' }, { step: 'Justification', marks: 2, description: 'Reasoning.' }],
      },
      'Numerical': {
        text: `[Mock sample] A quantity related to ${topic} is 6 units; it is doubled. Find the new value.`,
        answer: '12 units',
        scheme: [{ step: 'Formula/step', marks: 1, description: 'Doubling stated.' }, { step: 'Substitution', marks: 1, description: '6 x 2.' }, { step: 'Answer with unit', marks: 1, description: '12 units.' }],
        verification: 'Mock check: 6 x 2 = 12.',
      },
      'Code': {
        text: `[Mock sample] Write Python code to print the square of 7 (topic: ${topic}).`,
        answer: '```python\nprint(7 * 7)\n```',
        scheme: [{ step: 'Code', marks: 2, description: 'Correct Python.' }, { step: 'Output', marks: 2, description: 'Prints 49.' }],
        verification: 'Mock check: print(7*7) prints 49.',
      },
    };
    const questions = [];
    // Blueprint mode: exact per-type counts (repeat template with suffix if >1).
    const plan = spec.blueprint && Object.keys(spec.blueprint).length
      ? Object.entries(spec.blueprint).flatMap(([type, n]) => Array.from({ length: Number(n) }, (_, k) => ({ type, k })))
      : Array.from({ length: spec.count }, (_, i) => ({ type: spec.types[i % spec.types.length], k: 0 }));
    // Total-marks mode (no blueprint): stretch/shrink marks so the sum hits the target.
    const adjustScheme = (q, delta) => {
      let d = delta;
      for (let s = q.marking_scheme.length - 1; s >= 0 && d !== 0; s--) {
        const step = q.marking_scheme[s];
        const change = d > 0 ? d : Math.max(d, -step.marks);
        step.marks += change;
        d -= change;
      }
    };
    for (const item of plan) {
      const { type, k } = item;
      const i = questions.length;
      const t = templates[type];
      questions.push({
        subject: spec.subject, chapter: topic, topic,
        type, difficulty: spec.difficulty, marks: marks[type],
        text: k > 0 ? `${t.text} (variant ${k + 1})` : t.text, options: t.options || null, answer: t.answer,
        marking_scheme: t.scheme,
        source_label: ctx.materials?.length ? 'From your material' : 'AI predicted',
        source_detail: ctx.materials?.length ? ctx.materials[0].title : null,
        topic_frequency: null,
        verification: t.verification || 'Mock sample — not board verified.',
      });
    }
    if (spec.totalMarks && !(spec.blueprint && Object.keys(spec.blueprint).length)) {
      const caps = { MCQ: 1, 'Assertion-Reason': 1, 'Very Short': 2, Short: 3, Long: 5, 'Case-Based': 5, Numerical: 5, Code: 5 };
      let current = questions.reduce((a, q) => a + q.marks, 0);
      let diff = spec.totalMarks - current;
      for (const q of questions) {
        if (diff === 0) break;
        if (diff > 0) {
          const canAdd = Math.max(0, (caps[q.type] || 1) - q.marks);
          if (!canAdd) continue;
          const add = Math.min(canAdd, diff);
          q.marks += add; adjustScheme(q, add); diff -= add;
        } else {
          const canCut = Math.max(0, q.marks - 1);
          if (!canCut) continue;
          const cut = Math.min(canCut, -diff);
          q.marks -= cut; adjustScheme(q, -cut); diff += cut;
        }
      }
    }
    return {
      title: `[Mock] ${spec.subject} Test — ${topic}`,
      insufficient_material: false, material_note: null,
      sources_found: [], topic_frequencies: [], questions,
    };
  }
}
