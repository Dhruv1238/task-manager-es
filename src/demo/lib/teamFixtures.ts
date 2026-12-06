/**
 * Invented wire answers of the team routes (GET / PUT /api/tenders/{id}/team), for the tests of
 * lib/team.ts, lib/packTeam.ts and the Team panel only: no real person, tender or document. Each
 * person also carries every kind of staff detail that must never reach the screen or the pack
 * (`SENSITIVE` lists the values), the way a careless answer might, so the privacy tests can check
 * that none of it survives the readers.
 */

/** Values that must never appear in anything read from an answer, rendered or printed. */
export const SENSITIVE = {
  phone: '+91 98100 12345',
  mobile: '9810012345',
  email: 'asha.verma@example.com',
  address: '14 Imaginary Lane, Faketown 110001',
  dob: '1988-02-29',
  age: '38 years old',
  pan: 'ABCDE1234F',
  aadhaar: '1234 5678 9012',
  passport: 'Z1234567',
  bank: '000123456789',
  ifsc: 'FAKE0001234',
  salary: 'Rs 1,20,000 per month',
  ctc: 'CTC 14.4 LPA',
  father: 'Shri Made-Up Verma',
  spouse: 'Smt Invented Verma',
  children: 'Two children',
  offerTitle: 'Offer letter and appointment terms',
  offerUrl: 'https://assets.example.com/staff/offer-letter.pdf',
  reviewUrl: 'https://assets.example.com/staff/annual-review.pdf',
  resignationUrl: 'https://assets.example.com/staff/resignation-mail.pdf',
  idUrl: 'https://assets.example.com/staff/pan-card.pdf',
  payslipUrl: 'https://assets.example.com/staff/payslip.pdf',
} as const

/**
 * The staff details a careless answer might carry beside the fields the screen reads (no key here
 * is a field the screen reads, so the fixtures spread it first and their own fields win).
 */
export const leaky = () => ({
  phone: SENSITIVE.phone,
  mobile: SENSITIVE.mobile,
  email: SENSITIVE.email,
  homeAddress: SENSITIVE.address,
  address: SENSITIVE.address,
  dateOfBirth: SENSITIVE.dob,
  dob: SENSITIVE.dob,
  age: SENSITIVE.age,
  pan: SENSITIVE.pan,
  aadhaar: SENSITIVE.aadhaar,
  passportNo: SENSITIVE.passport,
  bankAccount: SENSITIVE.bank,
  ifsc: SENSITIVE.ifsc,
  salary: SENSITIVE.salary,
  ctc: SENSITIVE.ctc,
  pay: { monthly: SENSITIVE.salary },
  familyDetails: { father: SENSITIVE.father, spouse: SENSITIVE.spouse, children: SENSITIVE.children },
  fatherName: SENSITIVE.father,
})

/** Documents of kinds that must never be shown or linked (offer, review, resignation, ID, pay). */
export const forbiddenDocs = () => [
  { kind: 'offer', title: SENSITIVE.offerTitle, url: SENSITIVE.offerUrl, pages: '1-3' },
  { kind: 'review', title: 'Annual review', url: SENSITIVE.reviewUrl, pages: '1' },
  { kind: 'resignation', title: 'Resignation e-mail', url: SENSITIVE.resignationUrl, pages: '1' },
  { kind: 'id', title: 'PAN card', url: SENSITIVE.idUrl, pages: '1' },
  { kind: 'payslip', title: 'Payslip', url: SENSITIVE.payslipUrl, pages: '1' },
  { title: 'A document of no kind', url: 'https://assets.example.com/staff/unknown.pdf' },
]

export function wirePerson(id: string, over: Record<string, unknown> = {}) {
  return {
    ...leaky(),
    id,
    name: `Person ${id}`,
    designation: 'Senior Manager, Events',
    department: 'Events',
    location: 'New Delhi',
    onStaffList: true,
    source: 'folder',
    years: { value: 12, basis: 'stated 10 years in 2024' },
    degree: { text: 'MBA (Marketing)', level: 'postgraduate', proofed: true },
    meets: 'yes',
    reasons: ['Proposed as team leader in 4 past bids', 'Years clear the minimum of 10'],
    warnings: [],
    pinned: false,
    history: {
      count: 4,
      last: [
        { tender: 'Make-Believe Expo 2026', month: '2026-10-01', role: 'Team Leader', years: 11, ...leaky() },
        { tender: 'Fictional Fest', month: '2026-06-01', role: 'Project Head', years: 10 },
      ],
      ...leaky(),
    },
    cv: { source: 'file', url: `https://assets.example.com/staff/${id}-cv.pdf`, pages: '1-2', ...leaky() },
    docs: [
      { kind: 'cv', title: 'CV', url: `https://assets.example.com/staff/${id}-cv.pdf`, pages: '1-2' },
      { kind: 'qualification', title: 'MBA degree certificate', url: `https://assets.example.com/staff/${id}-mba.pdf`, pages: '3' },
      { kind: 'experience', title: 'Experience letter, Imaginary Events Pvt Ltd', url: null, pages: '4' },
      ...forbiddenDocs(),
    ],
    confidence: 'high',
    cautions: ['A caution the screen reads only through warnings'],
    card: { ...leaky(), education: ['MBA'] },
    ...over,
  }
}

export function wireRole(key: string, over: Record<string, unknown> = {}) {
  return {
    ...leaky(),
    key,
    role: 'Project Head cum Team Leader',
    family: 'team_leader',
    familyLabel: 'Team leader',
    count: 1,
    minYears: 10,
    degree: { level: 'postgraduate', field: 'mass communication', text: "Master's degree in mass communication or MBA" },
    clause: 'p. 18, cl. 5.3',
    source: 'tender',
    edited: false,
    added: false,
    note: '',
    needed: 1,
    covered: 1,
    picks: [wirePerson('P001')],
    alternatives: [
      wirePerson('P002', {
        name: 'Person P002',
        meets: 'partly',
        onStaffList: false,
        warnings: ['Not on the current staff list', 'Years could not be confirmed'],
        years: { value: null, basis: 'no years on file' },
        cv: { source: 'past bid', url: null, pages: null },
      }),
      wirePerson('U003', { source: 'bids', onStaffList: false, meets: 'unverified', cv: { source: 'none', url: 'https://assets.example.com/should-not-link.pdf' }, degree: null }),
    ],
    pinned: [],
    removed: [],
    ...over,
  }
}

export function wireListing(over: Record<string, unknown> = {}) {
  return {
    ...leaky(),
    tenderId: 'estic',
    asOf: '2026-11-30',
    source: 'tender',
    note: '',
    families: [
      { id: 'team_leader', label: 'Team leader' },
      { id: 'content_writer', label: 'Content writer' },
      { id: 'graphic_design', label: 'Graphic designer' },
    ],
    roles: [
      wireRole('aaaaaaaaaaaa'),
      wireRole('bbbbbbbbbbbb', {
        role: 'Content Writer',
        family: 'content_writer',
        familyLabel: 'Content writer',
        count: 2,
        minYears: 3,
        degree: null,
        clause: 'p. 18, cl. 5.4',
        needed: 2,
        covered: 1,
        picks: [wirePerson('P004', { name: 'Person P004', designation: 'Copywriter', years: { value: 6.5, basis: 'career since 2020' }, degree: { text: 'BA (English)', level: 'graduate', proofed: false } })],
        alternatives: [],
      }),
    ],
    removedRoles: [],
    staff: [wirePerson('P999')],
    ...over,
  }
}
