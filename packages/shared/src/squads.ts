import type { Squads } from './engine';

/** Fictional teams and players: the demo makes no claims about real cricketers. */
export const DEMO_SQUADS: Squads = {
  A: {
    name: 'Mumbai Monsoons',
    short: 'MUM',
    players: ['Aarav Deshmukh', 'Rohan Kulkarni', 'Vihaan Sethi', 'Kabir Rane', 'Dev Malhotra', 'Ishaan Patkar',
      'Neel Bhosale', 'Arjun Tamhane', 'Yash Gokhale', 'Farhan Shaikh', 'Omkar Jadhav'],
    bowlers: [9, 10, 7, 8, 6, 5],
  },
  B: {
    name: 'Bengaluru Blazers',
    short: 'BLR',
    players: ['Karthik Hegde', 'Aditya Rao', 'Nikhil Gowda', 'Samarth Shetty', 'Pranav Iyengar', 'Manish Kamath',
      'Vikram Naidu', 'Tejas Murthy', 'Rahul Bhat', 'Zaid Ansari', 'Chetan Poojary'],
    bowlers: [10, 9, 8, 7, 6, 5],
  },
};
