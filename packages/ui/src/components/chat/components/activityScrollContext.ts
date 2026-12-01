import React from 'react';

export const ActivityScrollBoxContext = React.createContext(false);

export const useInsideActivityScrollBox = () => React.useContext(ActivityScrollBoxContext);
