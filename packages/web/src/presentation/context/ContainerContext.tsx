import React, { createContext, useContext, ReactNode } from "react";
import { DIContainer, container as defaultContainer } from "../../infrastructure/di/container";

const ContainerContext = createContext<DIContainer>(defaultContainer);

export const ContainerProvider: React.FC<{ container?: DIContainer; children: ReactNode }> = ({ container, children }) => {
  return (
    <ContainerContext.Provider value={container || defaultContainer}>
      {children}
    </ContainerContext.Provider>
  );
};

export const useContainer = () => {
  return useContext(ContainerContext);
};
