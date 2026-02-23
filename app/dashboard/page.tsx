"use client";

import DashboardOverView from "@/components/dashboard/dashboardOverview";
import InitialForm from "@/components/dashboard/initialform";
import React, { useEffect, useState } from "react";

const Page = () => {
  const [isMetaDataAvailable, setIsMetaDataAvailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const metadataRes = await fetch("/api/metadata/fetch");
        const metadataData = await metadataRes.json();
        setIsMetaDataAvailable(metadataData.exists);
      } catch (error) {
        console.error("Error fetching metadata:", error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, []);

  if (isLoading) {
    return (
      <div className="flex-1 flex w-full items-center justify-center p-4" />
    );
  }

  return (
    <div className="flex-1 w-full">
      {!isMetaDataAvailable ? (
        <div className="w-full flex items-center justify-center p-4 min-h-[calc(100vh-64px)]">
          <InitialForm />
        </div>
      ) : (
        <DashboardOverView />
      )}
    </div>
  );
};

export default Page;
