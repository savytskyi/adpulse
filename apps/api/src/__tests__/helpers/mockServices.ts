import { jest } from '@jest/globals';

export const mockStripe = {
  customers: {
    create: jest.fn(),
    retrieve: jest.fn(),
    update: jest.fn(),
    list: jest.fn(),
  },
  subscriptions: {
    create: jest.fn(),
    retrieve: jest.fn(),
    update: jest.fn(),
    cancel: jest.fn(),
    list: jest.fn(),
  },
  paymentMethods: {
    create: jest.fn(),
    retrieve: jest.fn(),
    attach: jest.fn(),
    detach: jest.fn(),
    list: jest.fn(),
  },
  setupIntents: {
    create: jest.fn(),
    retrieve: jest.fn(),
  },
  products: {
    list: jest.fn(),
    retrieve: jest.fn(),
  },
  prices: {
    list: jest.fn(),
    retrieve: jest.fn(),
  },
  webhooks: {
    constructEvent: jest.fn(),
  },
};

export const mockFirebaseAdmin = {
  messaging: jest.fn(() => ({
    send: jest.fn(),
    sendMulticast: jest.fn(),
  })),
  storage: jest.fn(() => ({
    bucket: jest.fn(() => ({
      file: jest.fn(() => ({
        save: jest.fn(),
        delete: jest.fn(),
        getSignedUrl: jest.fn(),
      })),
    })),
  })),
};

export const mockMailgun = {
  messages: {
    create: jest.fn(),
  },
};

export const mockGoogleAuth = {
  verifyIdToken: jest.fn(),
};

export const mockAppleAuth = {
  verifyIdToken: jest.fn(),
};

export const mockFacebookAuth = {
  get: jest.fn(),
};

export const mockPubSub = {
  subscription: jest.fn(() => ({
    on: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
  close: jest.fn(),
};

export const resetAllMocks = () => {
  Object.values(mockStripe).forEach(service => {
    Object.values(service).forEach(method => {
      if (typeof method === 'function' && 'mockReset' in method) {
        method.mockReset();
      }
    });
  });
  
  Object.values(mockFirebaseAdmin).forEach(service => {
    if (typeof service === 'function' && 'mockReset' in service) {
      service.mockReset();
    }
  });
};
