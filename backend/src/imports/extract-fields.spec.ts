import { extractFields, findPhone, parseDate } from './extract-fields';

const CV = `
RAFI AHMED
House 12, Road 5, Zindabazar, Sylhet
Mobile: +88 01712-345678 | Email: Rafi.Ahmed@student.sust.edu

Career Objective
To build useful software and drink a lot of tong cha
while doing it.

Education
B.Sc. (Engg.) in Computer Science and Engineering, Shahjalal University of Science and Technology
CGPA 3.61 (2021-22 session)

Personal Information
Date of Birth: 21st April 2003
Nationality: Bangladeshi

Hobbies & Interests
• Football • Photography
• Chess, tong cha

References
Available on request
`;

describe('extractFields', () => {
  const f = extractFields(CV);

  it('finds name (title-cased), email, phone and date of birth', () => {
    expect(f.name).toBe('Rafi Ahmed');
    expect(f.email).toBe('rafi.ahmed@student.sust.edu');
    expect(f.phone).toBe('01712345678');
    expect(f.dob).toBe('2003-04-21');
  });

  it('reads the department from the degree line', () => {
    expect(f.department).toBe('Computer Science and Engineering');
  });

  it('reads a bulleted hobby section until the next heading', () => {
    expect(f.hobbies).toEqual(['Football', 'Photography', 'Chess', 'tong cha']);
  });

  it('joins a wrapped objective into one bio', () => {
    expect(f.bio).toBe('To build useful software and drink a lot of tong cha while doing it.');
  });

  it('labelled lines win: "Name:", "Department of", "Designation:"', () => {
    const g = extractFields('Curriculum Vitae\nName: Nusrat Jahan\nDepartment of Physics, University of Dhaka\nDesignation: Research Assistant\nHobbies: reading; singing; reading');
    expect(g).toMatchObject({ name: 'Nusrat Jahan', department: 'Physics', profession: 'Research Assistant', hobbies: ['reading', 'singing'] });
  });

  it('a labelled line is one answer: the next line is not part of it', () => {
    const g = extractFields('Hobbies: football, chess\nDepartment of Statistics');
    expect(g).toMatchObject({ hobbies: ['football', 'chess'], department: 'Statistics' });
  });

  it('leaves out what it cannot find', () => {
    expect(extractFields('lorem ipsum dolor sit amet')).toEqual({});
  });
});

describe('patterns', () => {
  it.each([
    ['01712345678', '01712345678'],
    ['+8801812345678', '01812345678'],
    ['call 017-1234-5678 now', '01712345678'],
    ['01212345678', undefined], // 012 is not a mobile prefix
    ['017123456789', undefined], // too long
  ])('phone %s → %s', (text, expected) => {
    expect(findPhone(text)).toBe(expected);
  });

  it.each([
    ['2003-04-21', '2003-04-21'],
    ['21/04/2003', '2003-04-21'],
    ['21.4.2003', '2003-04-21'],
    ['April 21, 2003', '2003-04-21'],
    ['21 Apr 2003', '2003-04-21'],
    ['31/02/2003', undefined],
    ['soon', undefined],
  ])('date %s → %s', (text, expected) => {
    expect(parseDate(text)).toBe(expected);
  });
});
