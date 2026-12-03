// Preset questions for the help bubble (components/support/support-bubble.tsx).
// Edit, add or remove entries here. Keep answers short and plain, and do not
// use em dashes in website copy. The topic is what organizers see in the
// Support tab when someone opens an issue after reading this answer.

export type SupportFaq = { id: string; topic: string; question: string; answer: string[] };

export const SUPPORT_GREETING = 'Hi! I am the MIBC help desk. Pick a question below. If it does not solve your problem, you can chat with our team.';

export const SUPPORT_FAQ: SupportFaq[] = [
  {
    id: 'no-ticket',
    topic: 'Ticket not received',
    question: 'I have not received my ticket',
    answer: [
      'Tickets are emailed one by one, so it can take a while for everyone to get theirs.',
      'Check your Spam, Promotions and Updates folders, and search your inbox for "MIBC".',
      'Make sure you are checking the email address you registered with.',
    ],
  },
  {
    id: 'use-ticket',
    topic: 'Using the ticket',
    question: 'How do I use my ticket at the entrance?',
    answer: [
      'Your ticket has a QR code. Show it on your phone at the entrance and our team will scan it.',
      'Turn your screen brightness up and keep the code steady. A printed copy works too.',
      'Each ticket can be scanned once, so do not share the code with anyone.',
    ],
  },
  {
    id: 'lost-ticket',
    topic: 'Lost ticket',
    question: 'I deleted or lost my ticket email',
    answer: [
      'No problem. Your registration is still saved.',
      'Chat with our team and include your Student ID. We will check your registration and help you get your ticket back.',
    ],
  },
  {
    id: 'wrong-details',
    topic: 'Wrong details',
    question: 'My name or details on the ticket are wrong',
    answer: [
      'Chat with our team, tell us what is wrong and what it should be, and include your Student ID.',
      'We will correct your registration.',
    ],
  },
  {
    id: 'transfer',
    topic: 'Ticket transfer',
    question: 'Can someone else use my ticket?',
    answer: [
      'Each ticket is registered to one person and can only be scanned once.',
      'If you cannot attend and want to ask about a change, chat with our team.',
    ],
  },
  {
    id: 'scan-problem',
    topic: 'Scan problem',
    question: 'My ticket did not scan or says already used',
    answer: [
      'At the venue, go to the help desk at the entrance. Organizers can find you by name or Student ID.',
      'If you are not at the venue yet, chat with our team so we can check your ticket before you arrive.',
    ],
  },
  {
    id: 'event-info',
    topic: 'Event information',
    question: 'Where can I find the date, time and venue?',
    answer: [
      'Event details are shared on this website and on the official NSU MIBC pages.',
      'If something is unclear, chat with our team and we will answer.',
    ],
  },
];

export const SUPPORT_OTHER_TOPIC = 'Something else';
