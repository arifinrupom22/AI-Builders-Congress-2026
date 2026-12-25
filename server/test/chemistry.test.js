import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher } from '../src/ai/teacher.js';
import {
  checkChemicalBalance,
  findChemicalEquations,
  isChemistryBalanceQuestion,
} from '../src/ai/chemistry.js';
import { buildGeneralMessages } from '../src/ai/prompts.js';

function stubRetrieval() {
  return {
    async search({ query }) {
      return {
        results: [],
        queryTerms: query.split(/\s+/).filter(Boolean),
        unknownTerms: [],
        knownTerms: 0,
        vocabularyOk: false,
        reason: 'too_many_unknown_terms',
        candidates: [],
        documentsSearched: 0,
        hasMaterials: false,
        searchedMaterialIds: [],
        minScore: 0.35,
        topK: 6,
        supported: false,
      };
    },
    async allPassages() {
      return [];
    },
  };
}

test('chemical balancing questions are recognised without catching other uses of balance', () => {
  assert.equal(isChemistryBalanceQuestion('Balance the chemical equation: Fe + O2 -> Fe2O3.'), true);
  assert.equal(isChemistryBalanceQuestion('Balance: CH4 + O2 = CO2 + H2O'), true);
  assert.equal(isChemistryBalanceQuestion('Fe + O2 → Fe2O3 সমীকরণটি সমতা করো।'), true);
  assert.equal(isChemistryBalanceQuestion('What is a balance sheet?'), false);
  assert.equal(isChemistryBalanceQuestion('Solve x + y = 7'), false);
  assert.equal(isChemistryBalanceQuestion('Balance the equation 2x + 3 = 7'), false);
  assert.equal(isChemistryBalanceQuestion('Balance: A + B = C'), false);
  assert.equal(isChemistryBalanceQuestion('Balance: Fe + S -> FeS'), true);
});

test('the atom checker accepts balanced equations and explains a mismatch', () => {
  const balancedFe = checkChemicalBalance('**Final balanced form:** **4 Fe + 3 O₂ → 2 Fe₂O₃**');
  assert.equal(balancedFe.status, 'balanced');
  assert.deepEqual(balancedFe.left, { Fe: 4, O: 6 });
  assert.deepEqual(balancedFe.right, { Fe: 4, O: 6 });

  const wrongFe = checkChemicalBalance('**Final balanced form:** **2 Fe + 3 O₂ → Fe₂O₃**');
  assert.equal(wrongFe.status, 'unbalanced');
  assert.deepEqual(wrongFe.unbalanced, ['O']);
  assert.deepEqual(wrongFe.left, { Fe: 2, O: 6 });
  assert.deepEqual(wrongFe.right, { Fe: 2, O: 3 });

  assert.equal(checkChemicalBalance('Ca(OH)2 + H2SO4 -> CaSO4 + 2H2O').status, 'balanced');
  assert.equal(checkChemicalBalance('Fe + Cl2 = FeCl3').status, 'unbalanced');
});

test('explanation arrows in an atom check are not mistaken for equations', () => {
  const answer = [
    '**Balanced equation:** 4 Fe + 3 O₂ → 2 Fe₂O₃',
    'Check:',
    '- Left side: 4 Fe + 3 O₂ → Fe atoms = 4, O atoms = 6.',
    '- Right side: 2 Fe₂O₃ → Fe atoms = 4, O atoms = 6.',
    '**Final balanced form:** **4 Fe + 3 O₂ → 2 Fe₂O₃**.',
  ].join('\n');
  const equations = findChemicalEquations(answer);
  assert.equal(equations.length, 2, 'only the two real equations, explanation mappings skipped');
  assert.equal(checkChemicalBalance(answer).status, 'balanced');
});

test('a chemistry prompt asks for an atom check and balanced final equation', () => {
  const messages = buildGeneralMessages({
    question: 'Balance the chemical equation: Fe + O2 -> Fe2O3.',
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.match(messages[1].content, /CHEMISTRY EQUATION SHAPE/);
  assert.match(messages[1].content, /never change a formula's subscripts/i);
  assert.match(messages[1].content, /smallest whole-number coefficients/i);
  assert.doesNotMatch(messages[1].content, /MATHS SOLUTION SHAPE/);
});

test('an unbalanced chemical answer is retried once and corrected', async () => {
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return {
        content:
          calls.length === 1
            ? '**Balanced equation:**\n\n2 Fe + 3 O2 → Fe2O3\n\nBoth sides match.'
            : '**Balanced equation:**\n\n4 Fe + 3 O2 → 2 Fe2O3\n\nLeft: Fe=4, O=6. Right: Fe=4, O=6.',
        providerId: 'stub',
      };
    },
  };
  const logger = { info() {}, warn() {}, debug() {} };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger,
  });
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'Balance the chemical equation: Fe + O2 -> Fe2O3.',
    scope: 'general',
  });
  assert.equal(result.kind, 'general');
  assert.equal(result.generationMode, 'live');
  assert.equal(calls.length, 2, 'an unbalanced first answer gets one corrective retry');
  const retryPrompt = calls[1].at(-1).content;
  assert.match(retryPrompt, /CHEMISTRY CHECK/);
  assert.match(retryPrompt, /Left side atoms: Fe=2, O=6/);
  assert.match(retryPrompt, /Right side atoms: Fe=2, O=3/);
  assert.equal(checkChemicalBalance(result.answer).status, 'balanced');
  assert.match(result.answer, /4 Fe \+ 3 O2 → 2 Fe2O3/);
  assert.ok(result.warnings.some((warning) => warning.code === 'chemistry_balance_corrected'));
});
