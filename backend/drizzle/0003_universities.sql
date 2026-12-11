-- Universities in Bangladesh whose students can join OnlyYou (D-006).
-- An email is accepted when its domain, or a parent domain, is in `domains`
-- (e.g. student.<x>.edu matches <x>.edu). Admins add more from university_requests.
-- IMPORTANT: verify every domain against the university's real email system before launch.
-- Re-running is safe: existing slugs are left alone.
INSERT INTO universities (slug, name, short_name, domains, type, division, district) VALUES
  -- public
  ('du',     'University of Dhaka',                                    'DU',     '{du.ac.bd}',          'public',  'dhaka',      'Dhaka'),
  ('buet',   'Bangladesh University of Engineering and Technology',    'BUET',   '{buet.ac.bd}',        'public',  'dhaka',      'Dhaka'),
  ('ju',     'Jahangirnagar University',                               'JU',     '{juniv.edu}',         'public',  'dhaka',      'Dhaka'),
  ('jnu',    'Jagannath University',                                   'JnU',    '{jnu.ac.bd}',         'public',  'dhaka',      'Dhaka'),
  ('bup',    'Bangladesh University of Professionals',                 'BUP',    '{bup.edu.bd}',        'public',  'dhaka',      'Dhaka'),
  ('mist',   'Military Institute of Science and Technology',           'MIST',   '{mist.ac.bd}',        'public',  'dhaka',      'Dhaka'),
  ('iut',    'Islamic University of Technology',                       'IUT',    '{iut-dhaka.edu}',     'public',  'dhaka',      'Gazipur'),
  ('mbstu',  'Mawlana Bhashani Science and Technology University',     'MBSTU',  '{mbstu.ac.bd}',       'public',  'dhaka',      'Tangail'),
  ('cu',     'University of Chittagong',                               'CU',     '{cu.ac.bd}',          'public',  'chattogram', 'Chattogram'),
  ('cuet',   'Chittagong University of Engineering and Technology',    'CUET',   '{cuet.ac.bd}',        'public',  'chattogram', 'Chattogram'),
  ('cou',    'Comilla University',                                     'CoU',    '{cou.ac.bd}',         'public',  'chattogram', 'Cumilla'),
  ('nstu',   'Noakhali Science and Technology University',             'NSTU',   '{nstu.edu.bd}',       'public',  'chattogram', 'Noakhali'),
  ('ru',     'University of Rajshahi',                                 'RU',     '{ru.ac.bd}',          'public',  'rajshahi',   'Rajshahi'),
  ('ruet',   'Rajshahi University of Engineering and Technology',      'RUET',   '{ruet.ac.bd}',        'public',  'rajshahi',   'Rajshahi'),
  ('pust',   'Pabna University of Science and Technology',             'PUST',   '{pust.ac.bd}',        'public',  'rajshahi',   'Pabna'),
  ('ku',     'Khulna University',                                      'KU',     '{ku.ac.bd}',          'public',  'khulna',     'Khulna'),
  ('kuet',   'Khulna University of Engineering and Technology',        'KUET',   '{kuet.ac.bd}',        'public',  'khulna',     'Khulna'),
  ('iu',     'Islamic University, Bangladesh',                         'IU',     '{iu.ac.bd}',          'public',  'khulna',     'Kushtia'),
  ('just',   'Jashore University of Science and Technology',           'JUST',   '{just.edu.bd}',       'public',  'khulna',     'Jashore'),
  ('bu',     'University of Barishal',                                 'BU',     '{bu.ac.bd}',          'public',  'barishal',   'Barishal'),
  ('pstu',   'Patuakhali Science and Technology University',           'PSTU',   '{pstu.ac.bd}',        'public',  'barishal',   'Patuakhali'),
  ('sust',   'Shahjalal University of Science and Technology',         'SUST',   '{sust.edu}',          'public',  'sylhet',     'Sylhet'),
  ('sau',    'Sylhet Agricultural University',                         'SAU',    '{sau.ac.bd}',         'public',  'sylhet',     'Sylhet'),
  ('brur',   'Begum Rokeya University',                                'BRUR',   '{brur.ac.bd}',        'public',  'rangpur',    'Rangpur'),
  ('hstu',   'Hajee Mohammad Danesh Science and Technology University','HSTU',   '{hstu.ac.bd}',        'public',  'rangpur',    'Dinajpur'),
  ('bau',    'Bangladesh Agricultural University',                     'BAU',    '{bau.edu.bd}',        'public',  'mymensingh', 'Mymensingh'),
  ('jkkniu', 'Jatiya Kabi Kazi Nazrul Islam University',               'JKKNIU', '{jkkniu.edu.bd}',     'public',  'mymensingh', 'Mymensingh'),
  -- private
  ('nsu',    'North South University',                                 'NSU',    '{northsouth.edu}',    'private', 'dhaka',      'Dhaka'),
  ('bracu',  'BRAC University',                                        'BracU',  '{bracu.ac.bd}',       'private', 'dhaka',      'Dhaka'),
  ('iub',    'Independent University, Bangladesh',                     'IUB',    '{iub.edu.bd}',        'private', 'dhaka',      'Dhaka'),
  ('aiub',   'American International University-Bangladesh',           'AIUB',   '{aiub.edu}',          'private', 'dhaka',      'Dhaka'),
  ('ewu',    'East West University',                                   'EWU',    '{ewubd.edu}',         'private', 'dhaka',      'Dhaka'),
  ('uiu',    'United International University',                        'UIU',    '{uiu.ac.bd}',         'private', 'dhaka',      'Dhaka'),
  ('diu',    'Daffodil International University',                      'DIU',    '{diu.edu.bd}',        'private', 'dhaka',      'Dhaka'),
  ('aust',   'Ahsanullah University of Science and Technology',        'AUST',   '{aust.edu}',          'private', 'dhaka',      'Dhaka'),
  ('ulab',   'University of Liberal Arts Bangladesh',                  'ULAB',   '{ulab.edu.bd}',       'private', 'dhaka',      'Dhaka'),
  ('iiuc',   'International Islamic University Chittagong',            'IIUC',   '{iiuc.ac.bd}',        'private', 'chattogram', 'Chattogram'),
  ('lu',     'Leading University',                                     'LU',     '{lus.ac.bd}',         'private', 'sylhet',     'Sylhet'),
  ('mu',     'Metropolitan University',                                'MU',     '{metrouni.edu.bd}',   'private', 'sylhet',     'Sylhet')
ON CONFLICT (slug) DO NOTHING;
