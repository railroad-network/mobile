/** For a fake station client whose member has no conversations. */
export const noInquiries = {
  myInquiries: async () => ({inquiries: []}),
  inquiryThread: async (): Promise<never> => {
    throw new Error('no such inquiry');
  },
};
