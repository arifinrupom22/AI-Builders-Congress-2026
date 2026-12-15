/**
 * Student education level and the fields that belong to it.
 *
 * The same component is used by onboarding and Settings, so the two forms can
 * never drift apart. Values are saved on the learning profile by the page that
 * owns the form; this component only edits the shape.
 */
import { useEffect, useState } from 'react';
import { Field } from './ui.jsx';
import { api } from '../lib/api.js';

export const EMPTY_EDUCATION = {
  level: null,
  levelId: null,
  subjectId: null,
  syllabusId: null,
  subjectCustom: '',
  chapter: '',
  classLevel: null,
  board: '',
  curriculum: '',
  group: '',
  institution: '',
  universityName: '',
  department: '',
  degree: '',
  academicYear: '',
  semester: '',
  custom: '',
};

const GROUPS = [
  { id: 'Science', en: 'Science', bn: 'বিজ্ঞান' },
  { id: 'Humanities', en: 'Humanities', bn: 'মানবিক' },
  { id: 'Business Studies', en: 'Business Studies', bn: 'ব্যবসায় শিক্ষা' },
];

const BOARDS = [
  'Dhaka',
  'Chattogram',
  'Rajshahi',
  'Khulna',
  'Barishal',
  'Sylhet',
  'Rangpur',
  'Mymensingh',
  'Madrasah',
  'Technical',
];

function text(value) {
  return typeof value === 'string' ? value : '';
}

const GROUP_LABELS = Object.fromEntries(GROUPS.map((group) => [group.id, group]));

/** "business-studies" -> "Business studies" for an id with no catalogue entry. */
function humaniseId(id) {
  const value = text(id).replace(/[-_]+/g, ' ').trim();
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

function levelFallbackLabel(education, bn) {
  const match = /^class-(\d{1,2})$/.exec(text(education.levelId));
  if (match) return `Class ${match[1]}`;
  if (education.levelId === 'hsc') return 'HSC';
  if (education.levelId === 'university') return bn ? 'বিশ্ববিদ্যালয়' : 'University';
  if (education.level === 'other') return bn ? 'অন্যান্য' : 'Other';
  return '';
}

/**
 * The education values as labelled rows, for a read-only summary such as the
 * second onboarding step. Only fields that hold a value are returned, and the
 * labels come from the same catalogue the form uses, so the summary cannot
 * show a different class or subject from the one that was saved.
 */
export function summariseEducation(education, catalogue, language = 'en') {
  const bn = language === 'bn';
  const edu = { ...EMPTY_EDUCATION, ...(education ?? {}) };
  const level = (catalogue?.levels ?? []).find((entry) => entry.id === edu.levelId);
  const subject = (catalogue?.subjects?.[edu.levelId] ?? []).find(
    (entry) => entry.id === edu.subjectId,
  );
  const syllabus = (catalogue?.syllabuses?.[edu.levelId] ?? []).find(
    (entry) => entry.id === edu.syllabusId,
  );
  const rows = [];
  const add = (key, label, value) => {
    const cleaned = text(value).trim();
    if (cleaned) rows.push({ key, label, value: cleaned });
  };

  add('level', bn ? 'শ্রেণি বা স্তর' : 'Class or level', level?.label ?? levelFallbackLabel(edu, bn));
  add(
    'subject',
    bn ? 'বিষয়' : 'Subject',
    subject?.label ?? (text(edu.subjectCustom) || humaniseId(edu.subjectId)),
  );
  add(
    'board',
    bn ? 'শিক্ষা বোর্ড' : 'Education board',
    edu.board ? (bn ? `${edu.board} বোর্ড` : `${edu.board} Board`) : '',
  );
  add(
    'group',
    bn ? 'গ্রুপ' : 'Group',
    GROUP_LABELS[edu.group] ? (bn ? GROUP_LABELS[edu.group].bn : GROUP_LABELS[edu.group].en) : edu.group,
  );
  add('institution', bn ? 'প্রতিষ্ঠানের নাম' : 'Institution name', edu.institution);
  add(
    'syllabus',
    bn ? 'সিলেবাস' : 'Syllabus',
    syllabus?.label ?? humaniseId(edu.syllabusId),
  );
  add('chapter', bn ? 'অধ্যায় বা টপিক' : 'Chapter or topic', edu.chapter);

  return rows;
}

export function EducationFields({ value, onChange, language = 'en' }) {
  const bn = language === 'bn';
  const education = { ...EMPTY_EDUCATION, ...(value ?? {}) };
  const set = (patch) => onChange({ ...education, ...patch });
  // The class, subject and syllabus lists come from the server catalogue, so
  // the form and the saved ids cannot drift apart.
  const [catalogue, setCatalogue] = useState(null);
  useEffect(() => {
    let alive = true;
    api
      .curriculum()
      .then((data) => {
        if (alive) setCatalogue(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const levelList = catalogue?.levels ?? [];
  const selectedLevel = levelList.find((level) => level.id === education.levelId) ?? null;
  const subjects = selectedLevel
    ? catalogue?.subjects?.[selectedLevel.id] ?? []
    : [];
  const syllabuses = selectedLevel
    ? catalogue?.syllabuses?.[selectedLevel.id] ?? []
    : [];
  const isUniversity = selectedLevel?.stage === 'university';

  return (
    <div className="education-fields">
      <Field
        label={bn ? 'শ্রেণি বা স্তর' : 'Class or level'}
        hint={
          bn
            ? 'শ্রেণি বাছাই করলে বিষয় ও সিলেবাসের তালিকা দেখাবে।'
            : 'Choose a class to show its subject and syllabus lists.'
        }
      >
        {({ id, ...aria }) => (
          <select
            id={id}
            className="ls-input"
            value={education.levelId ?? (education.level === 'other' ? 'other' : '')}
            onChange={(event) => {
              const id = event.target.value;
              if (!id) {
                set({ ...EMPTY_EDUCATION });
                return;
              }
              if (id === 'other') {
                set({ ...EMPTY_EDUCATION, level: 'other' });
                return;
              }
              const chosen = levelList.find((level) => level.id === id) ?? null;
              const classMatch = /^class-(\d{1,2})$/.exec(id);
              // Start clean when the class changes, so a subject from another
              // class cannot stay behind a new level.
              set({
                ...EMPTY_EDUCATION,
                levelId: id,
                level: chosen?.kind ?? null,
                classLevel: classMatch ? classMatch[1] : null,
              });
            }}
            {...aria}
          >
            <option value="">{bn ? 'নির্বাচন করা হয়নি' : 'Not selected'}</option>
            {levelList.map((level) => (
              <option key={level.id} value={level.id}>
                {level.label}
              </option>
            ))}
            <option value="other">{bn ? 'অন্যান্য' : 'Other'}</option>
          </select>
        )}
      </Field>

      {education.levelId ? (
        <div className="settings-grid">
          <Field
            label={bn ? 'বিষয়' : 'Subject'}
            hint={isUniversity ? (bn ? 'আপনার কোর্সের নাম লিখুন।' : 'Type your course name.') : undefined}
          >
            {({ id, ...aria }) =>
              isUniversity ? (
                <input
                  id={id}
                  className="ls-input"
                  type="text"
                  value={education.subjectCustom ?? ''}
                  onChange={(event) =>
                    set({ subjectId: 'custom', subjectCustom: event.target.value })
                  }
                  placeholder={bn ? 'যেমন: কম্পিউটার সায়েন্স' : 'e.g. Computer Science'}
                  {...aria}
                />
              ) : (
                <select
                  id={id}
                  className="ls-input"
                  value={education.subjectId ?? ''}
                  onChange={(event) => {
                    const subjectId = event.target.value || null;
                    set({
                      subjectId,
                      subjectCustom: subjectId === 'custom' ? education.subjectCustom : '',
                    });
                  }}
                  {...aria}
                >
                  <option value="">{bn ? 'বিষয় বেছে নিন' : 'Choose a subject'}</option>
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.label}
                    </option>
                  ))}
                  <option value="custom">{bn ? 'অন্য বিষয় (লিখুন)' : 'Other subject (type it)'}</option>
                </select>
              )
            }
          </Field>
          {!isUniversity && education.subjectId === 'custom' ? (
            <Field label={bn ? 'বিষয়ের নাম' : 'Subject name'}>
              {({ id, ...aria }) => (
                <input
                  id={id}
                  className="ls-input"
                  type="text"
                  value={education.subjectCustom ?? ''}
                  onChange={(event) => set({ subjectCustom: event.target.value })}
                  {...aria}
                />
              )}
            </Field>
          ) : null}
          <Field label={bn ? 'সিলেবাস' : 'Syllabus'}
            hint={bn ? 'এটি শুধু একটি লেবেল; সিলেবাসের বিষয়বস্তু সংরক্ষণ করা হয় না।' : 'This is a label only; the app does not store syllabus content.'}
          >
            {({ id, ...aria }) => (
              <select
                id={id}
                className="ls-input"
                value={education.syllabusId ?? ''}
                onChange={(event) => set({ syllabusId: event.target.value || null })}
                {...aria}
              >
                <option value="">{bn ? 'সিলেবাস বেছে নিন' : 'Choose a syllabus'}</option>
                {syllabuses.map((syllabus) => (
                  <option key={syllabus.id} value={syllabus.id}>
                    {syllabus.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={bn ? 'অধ্যায় বা টপিক (ঐচ্ছিক)' : 'Chapter or topic (optional)'}
            hint={bn ? 'আপনি নিজে লিখুন; এটি ঐচ্ছিক।' : 'Type it yourself; it is optional.'}
          >
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                maxLength={120}
                value={education.chapter ?? ''}
                onChange={(event) => set({ chapter: event.target.value })}
                {...aria}
              />
            )}
          </Field>
        </div>
      ) : null}

      {education.level === 'school' ? (
        <div className="settings-grid">
          <Field label={bn ? 'শিক্ষা বোর্ড' : 'Education board'}>
            {({ id, ...aria }) => (
              <select
                id={id}
                className="ls-input"
                value={text(education.board)}
                onChange={(event) => set({ board: event.target.value })}
                {...aria}
              >
                <option value="">{bn ? 'বোর্ড বেছে নিন' : 'Choose a board'}</option>
                {BOARDS.map((board) => (
                  <option key={board} value={board}>
                    {bn ? `${board} বোর্ড` : `${board} Board`}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={bn ? 'কারিকুলাম' : 'Curriculum'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.curriculum)}
                onChange={(event) => set({ curriculum: event.target.value })}
                placeholder={bn ? 'যেমন: জাতীয় কারিকুলাম' : 'e.g. National curriculum'}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'গ্রুপ' : 'Group'}>
            {({ id, ...aria }) => (
              <select
                id={id}
                className="ls-input"
                value={text(education.group)}
                onChange={(event) => set({ group: event.target.value })}
                {...aria}
              >
                <option value="">{bn ? 'গ্রুপ বেছে নিন' : 'Choose a group'}</option>
                {GROUPS.map((group) => (
                  <option key={group.id} value={group.id}>
                    {bn ? group.bn : group.en}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={bn ? 'প্রতিষ্ঠানের নাম' : 'Institution name'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.institution)}
                onChange={(event) => set({ institution: event.target.value })}
                {...aria}
              />
            )}
          </Field>
        </div>
      ) : null}

      {education.level === 'college' ? (
        <div className="settings-grid">
          <Field label={bn ? 'গ্রুপ' : 'Study group'}>
            {({ id, ...aria }) => (
              <select
                id={id}
                className="ls-input"
                value={text(education.group)}
                onChange={(event) => set({ group: event.target.value })}
                {...aria}
              >
                <option value="">{bn ? 'গ্রুপ বেছে নিন' : 'Choose a group'}</option>
                {GROUPS.map((group) => (
                  <option key={group.id} value={group.id}>
                    {bn ? group.bn : group.en}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={bn ? 'শিক্ষা বোর্ড' : 'Education board'}>
            {({ id, ...aria }) => (
              <select
                id={id}
                className="ls-input"
                value={text(education.board)}
                onChange={(event) => set({ board: event.target.value })}
                {...aria}
              >
                <option value="">{bn ? 'বোর্ড বেছে নিন' : 'Choose a board'}</option>
                {BOARDS.map((board) => (
                  <option key={board} value={board}>
                    {bn ? `${board} বোর্ড` : `${board} Board`}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={bn ? 'কারিকুলাম' : 'Curriculum'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.curriculum)}
                onChange={(event) => set({ curriculum: event.target.value })}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'প্রতিষ্ঠানের নাম' : 'Institution name'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.institution)}
                onChange={(event) => set({ institution: event.target.value })}
                {...aria}
              />
            )}
          </Field>
        </div>
      ) : null}

      {education.level === 'university' ? (
        <div className="settings-grid">
          <Field label={bn ? 'বিশ্ববিদ্যালয়ের নাম' : 'University name'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.universityName)}
                onChange={(event) => set({ universityName: event.target.value })}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'বিভাগ' : 'Department'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.department)}
                onChange={(event) => set({ department: event.target.value })}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'ডিগ্রি' : 'Degree'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.degree)}
                onChange={(event) => set({ degree: event.target.value })}
                placeholder={bn ? 'যেমন: BSc, BA, BBA' : 'e.g. BSc, BA, BBA'}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'শিক্ষাবর্ষ' : 'Academic year'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.academicYear)}
                onChange={(event) => set({ academicYear: event.target.value })}
                placeholder={bn ? 'যেমন: ১ম, ২য়, ৩য়, ৪র্থ' : 'e.g. 1st, 2nd, 3rd, 4th'}
                {...aria}
              />
            )}
          </Field>
          <Field label={bn ? 'সেমিস্টার' : 'Semester'}>
            {({ id, ...aria }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={text(education.semester)}
                onChange={(event) => set({ semester: event.target.value })}
                placeholder={bn ? 'যেমন: ১ম সেমিস্টার' : 'e.g. 1st semester'}
                {...aria}
              />
            )}
          </Field>
        </div>
      ) : null}

      {education.level === 'other' ? (
        <Field
          label={bn ? 'আপনার শিক্ষার তথ্য' : 'Your educational information'}
          hint={bn ? 'যেমন: নিজে শিখছি, পেশাগত কোর্স, উন্মুক্ত বিশ্ববিদ্যালয়।' : 'e.g. self-taught, a professional course, open university.'}
        >
          {({ id, ...aria }) => (
            <textarea
              id={id}
              className="ls-input ls-input--area"
              rows={2}
              maxLength={240}
              value={text(education.custom)}
              onChange={(event) => set({ custom: event.target.value })}
              {...aria}
            />
          )}
        </Field>
      ) : null}
    </div>
  );
}

export default EducationFields;
