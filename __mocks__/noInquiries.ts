export const noInquiries = {
  myInquiries: async () => ({inquiries: []}),
  inquiryThread: async (): Promise<never> => {
    throw new Error('no such inquiry');
  },
};
