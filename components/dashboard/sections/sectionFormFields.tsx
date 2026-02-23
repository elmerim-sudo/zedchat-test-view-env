'use client';

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import React from "react";

interface KnowledgeSource {
  id: string;
  name: string;
  type: string;
}

interface SectionFormFieldsProps {
  formData: SectionFormData;
  setFormData: (data: SectionFormData) => void;
  selectedSources: string[];
  setSelectedSources: (sources: string[]) => void;
  knowledgeSources: KnowledgeSource[];
  isLoadingSources: boolean;
  isDisabled: boolean;
}

const TONE_OPTIONS = [
  {
    value: "strict",
    label: "Tiukka",
    badge: "Faktoja",
    description: "Vastaa vain jos olet täysin varma. Ei small talkia.",
  },
  {
    value: "neutral",
    label: "Neutraali",
    description: "Ammattimainen, ytimekäs ja suora.",
  },
  {
    value: "friendly",
    label: "Ystävällinen",
    description: "Lämmin ja keskustelumainen. Sopii yleisiin UKK-kysymyksiin.",
  },
  {
    value: "empathetic",
    label: "Empaattinen",
    description: "Tukea antava, anteeksipyytelevä ja rauhoittava.",
  },
];

const SectionFormFields = ({
  formData,
  setFormData,
  selectedSources,
  setSelectedSources,
  knowledgeSources,
  isLoadingSources,
  isDisabled,
}: SectionFormFieldsProps) => {
  return (
    <>
      <div className="space-y-4">
        <h4 className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
          Perustiedot
        </h4>
        <div className="space-y-2">
          <Label className="text-zinc-300">Aiheen nimi</Label>
          <Input
            placeholder="esim. Laskutusohjeet"
            className="bg-white/2 border-white/10 text-white placeholder:text-zinc-600"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            disabled={isDisabled}
          />
        </div>

        <div className="space-y-2">
          <Label className="text-zinc-300">Kuvaus</Label>
          <Input
            placeholder="Milloin tekoälyn tulisi käyttää tätä osiota?"
            className="bg-white/2 border-white/10 text-white placeholder:text-zinc-600"
            value={formData.description}
            onChange={(e) =>
              setFormData({ ...formData, description: e.target.value })
            }
            disabled={isDisabled}
          />
          <p className="text-[11px] text-zinc-500">
            Käytetään reititysmallin päätöksenteossa, milloin tämä osio aktivoidaan.
          </p>
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
              Tietolähteet
            </h4>
            <span className="text-xs text-zinc-500">
              {selectedSources.length} liitettyä
            </span>
          </div>
          <Select
            value={selectedSources[0] || ""}
            onValueChange={(value) => {
              if (!selectedSources.includes(value)) {
                setSelectedSources([...selectedSources, value]);
              }
            }}
            disabled={isDisabled}
          >
            <SelectTrigger className="bg-white/2 border-white/10 text-white">
              <SelectValue
                placeholder={
                  isLoadingSources
                    ? "Ladataan lähteitä..."
                    : "Valitse tietolähteet..."
                }
              />
            </SelectTrigger>
            <SelectContent className="bg-[#0A0A0E] border-white/10 text-zinc-300">
              {knowledgeSources.length > 0 ? (
                knowledgeSources?.map((source) => (
                  <SelectItem key={source.id} value={source.id}>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-zinc-500 capitalize">
                        [{source.type}]
                      </span>
                      <span>{source.name}</span>
                    </div>
                  </SelectItem>
                ))
              ) : (
                <SelectItem value="none" disabled>
                  Ei saatavilla olevia tietolähteitä
                </SelectItem>
              )}
            </SelectContent>
          </Select>

          {selectedSources?.length > 0 && (
            <div className="space-y-2">
              {selectedSources?.map((sourceId) => {
                const source = knowledgeSources?.find((s) => s.id === sourceId);
                if (!source) return null;
                return (
                  <div
                    key={sourceId}
                    className="flex items-center justify-between p-2 rounded-md bg-white/5 border border-white/10"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-zinc-500 capitalize">
                        [{source.type}]
                      </span>
                      <span className="text-sm text-zinc-300">
                        {source.name}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 text-zinc-500 hover:text-red-400"
                        onClick={() =>
                          setSelectedSources(
                            selectedSources.filter((id) => id !== sourceId)
                          )
                        }
                        disabled={isDisabled}
                      >
                        ×
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <h4 className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
            Sävy
          </h4>

          <RadioGroup
            value={formData.tone}
            onValueChange={(value) =>
              setFormData({ ...formData, tone: value as Tone })
            }
            className="grid grid-cols-1 gap-2"
            disabled={isDisabled}
          >
            {TONE_OPTIONS.map((option) => (
              <div
                key={option.value}
                className="flex items-center space-x-2 rounded-md border border-white/5 bg-white/1 p-3 hover:bg-white/5 transition-colors"
              >
                <RadioGroupItem
                  value={option.value}
                  id={option.value}
                  className="border-white/20 text-indigo-500"
                />
                <Label htmlFor={option.value} className="flex-1 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-200 font-medium">
                      {option.label}
                    </span>
                    {option.badge && (
                      <span className="text-[10px] bg-red-500/10 text-red-500 px-1.5 rounded-sm border border-red-500/10">
                        {option.badge}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-zinc-500 font-normal">
                    {option.description}
                  </span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>

        <div className="space-y-4">
          <h4 className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
            Rajaussäännöt
          </h4>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="text-zinc-300 text-xs">Sallitut aiheet</Label>
              <Input
                className="bg-white/2 border-white/10 text-white placeholder:text-zinc-600 text-xs h-9"
                placeholder="esim. laskutus, palautukset"
                value={formData.allowedTopics}
                onChange={(e) =>
                  setFormData({ ...formData, allowedTopics: e.target.value })
                }
                disabled={isDisabled}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-zinc-300 text-xs">Estetyt aiheet</Label>
              <Input
                className="bg-white/2 border-white/10 text-white placeholder:text-zinc-600 text-xs h-9"
                placeholder="esim. kilpailijat"
                value={formData.blockedTopics}
                onChange={(e) =>
                  setFormData({ ...formData, blockedTopics: e.target.value })
                }
                disabled={isDisabled}
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export default SectionFormFields;