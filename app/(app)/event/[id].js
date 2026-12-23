import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest, subscribeToLiveUpdates } from "../../../lib/auth";

const MARKET_TABS = [
  { id: "gameLines", label: "Game lines" },
  { id: "playerProps", label: "Player props" },
  { id: "gameProps", label: "Game props" },
];

const MARKET_GROUPS = {
  gameLines: [
    { id: "spread", label: "Spread" },
    { id: "pointTotal", label: "Point total" },
    { id: "moneyline", label: "Moneyline" },
    { id: "teamTotal", label: "Team total" },
  ],
  playerProps: [
    { id: "points", label: "Points" },
    { id: "assists", label: "Assists" },
    { id: "rebounds", label: "Rebounds" },
    { id: "threes", label: "Threes" },
    { id: "steals", label: "Steals" },
    { id: "blocks", label: "Blocks" },
    { id: "turnovers", label: "Turnovers" },
    { id: "otherPlayerProps", label: "Other player props" },
  ],
  gameProps: [
    { id: "winningMargin", label: "Winning margin" },
    { id: "raceToPoints", label: "Race to points" },
    { id: "overtime", label: "Overtime" },
    { id: "otherGameProps", label: "Other" },
  ],
};

const MONEYLINE_PERIODS = [
  { id: "firstHalf", label: "1st Half", pattern: /\b(?:1st|first)\s*half\b|\bhalf\s*(?:1|one)\b|\b1h\b|\bh1\b/ },
  { id: "secondHalf", label: "2nd Half", pattern: /\b(?:2nd|second)\s*half\b|\bhalf\s*(?:2|two)\b|\b2h\b|\bh2\b/ },
  { id: "firstQuarter", label: "1st Quarter", pattern: /\b(?:1st|first)\s*quarter\b|\bquarter\s*(?:1|one)\b|\bq\s*1\b/ },
  { id: "secondQuarter", label: "2nd Quarter", pattern: /\b(?:2nd|second)\s*quarter\b|\bquarter\s*(?:2|two)\b|\bq\s*2\b/ },
  { id: "thirdQuarter", label: "3rd Quarter", pattern: /\b(?:3rd|third)\s*quarter\b|\bquarter\s*(?:3|three)\b|\bq\s*3\b/ },
  { id: "fourthQuarter", label: "4th Quarter", pattern: /\b(?:4th|fourth)\s*quarter\b|\bquarter\s*(?:4|four)\b|\bq\s*4\b/ },
  { id: "firstPeriod", label: "1st Period", pattern: /\b(?:1st|first)\s*period\b|\bperiod\s*(?:1|one)\b|\bp\s*1\b/ },
  { id: "secondPeriod", label: "2nd Period", pattern: /\b(?:2nd|second)\s*period\b|\bperiod\s*(?:2|two)\b|\bp\s*2\b/ },
  { id: "thirdPeriod", label: "3rd Period", pattern: /\b(?:3rd|third)\s*period\b|\bperiod\s*(?:3|three)\b|\bp\s*3\b/ },
];

const getMarketType = (market) =>
  String(market.sportsMarketType || market.sports_market_type || "").toLowerCase().replace(/[\s-]+/g, "_");

const normalizeMarketText = (value) =>
  String(value || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

const isMoneylineMarket = (market) =>
  /moneyline|money_line/.test(`${getMarketType(market)} ${market.question || ""} ${market.slug || ""}`.toLowerCase());

const getMoneylinePeriod = (market) => {
  if (!isMoneylineMarket(market)) return null;

  const details = [market.sportsMarketType || market.sports_market_type, market.question, market.slug]
    .map(normalizeMarketText)
    .join(" ");
  return MONEYLINE_PERIODS.find((period) => period.pattern.test(details)) || null;
};

const formatProbability = (probability) => {
  if (probability == null || probability === "" || !Number.isFinite(Number(probability))) {
    return "--";
  }
  return `${(Number(probability) * 100).toFixed(1)}%`;
};

const getOutcomeLabel = (outcome) => outcome.label || outcome.team || "--";
const getMarketKey = (market) => String(market.id);

const getMarketGroup = (market) => {
  const type = getMarketType(market);
  const details = `${type} ${market.question || ""}`.toLowerCase();

  if (/race[_ ]?to/.test(details)) {
    return { tab: "gameProps", group: "raceToPoints" };
  }
  if (/overtime|extra[_ ]?time/.test(details)) {
    return { tab: "gameProps", group: "overtime" };
  }
  if (/winning[_ ]?margin|margin[_ ]?of[_ ]?victory/.test(details)) {
    return { tab: "gameProps", group: "winningMargin" };
  }
  if (isMoneylineMarket(market)) {
    return { tab: "gameLines", group: "moneyline" };
  }
  if (/team[_ ]?total/.test(type)) {
    return { tab: "gameLines", group: "teamTotal" };
  }
  if (/spread|handicap/.test(type)) {
    return { tab: "gameLines", group: "spread" };
  }
  if (/point[_ ]?total|over[_ ]?under|(^|_)total($|_)/.test(type)) {
    return { tab: "gameLines", group: "pointTotal" };
  }
  if (/player|points|assists|rebounds|three[_ ]?pointers|threes|steals|blocks|turnovers|pra/.test(type)) {
    if (/points/.test(type)) return { tab: "playerProps", group: "points" };
    if (/assists/.test(type)) return { tab: "playerProps", group: "assists" };
    if (/rebounds/.test(type)) return { tab: "playerProps", group: "rebounds" };
    if (/three[_ ]?pointers|threes/.test(type)) return { tab: "playerProps", group: "threes" };
    if (/steals/.test(type)) return { tab: "playerProps", group: "steals" };
    if (/blocks/.test(type)) return { tab: "playerProps", group: "blocks" };
    if (/turnovers/.test(type)) return { tab: "playerProps", group: "turnovers" };
    return { tab: "playerProps", group: "otherPlayerProps" };
  }
  return { tab: "gameProps", group: "otherGameProps" };
};

const MarketRow = memo(({ market, period, moneylineMarket }) => {
  if (period) {
    const periodOutcomes = market?.outcomes || [];
    const baseOutcomes = moneylineMarket?.outcomes || [];
    const outcomes = baseOutcomes.length > 0 ? baseOutcomes : periodOutcomes;
    const periodOutcomeMap = new Map(
      periodOutcomes.map((outcome) => [getOutcomeLabel(outcome).trim().toLowerCase(), outcome])
    );

    return (
      <View style={styles.marketItem}>
        <Text style={styles.periodTitle}>{period.label}</Text>
        <View style={styles.outcomes}>
          {(outcomes.length > 0 ? outcomes : [{ id: `${period.id}-empty`, label: "Value" }]).map((outcome, index) => {
            const periodOutcome = periodOutcomeMap.get(getOutcomeLabel(outcome).trim().toLowerCase())
              || (periodOutcomes.length === outcomes.length ? periodOutcomes[index] : null);
            return (
              <View key={`${period.id}-${outcome.id}`} style={styles.outcome}>
                <Text style={styles.outcomeLabel}>{getOutcomeLabel(outcome)}</Text>
                <Text style={styles.probability}>{formatProbability(periodOutcome?.probability)}</Text>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.marketItem}>
      <Text style={styles.marketQuestion}>{market.question || market.slug || "Market"}</Text>
      <View style={styles.outcomes}>
        {market.outcomes?.map((outcome) => (
          <View key={outcome.id} style={styles.outcome}>
            <Text style={styles.outcomeLabel}>{getOutcomeLabel(outcome)}</Text>
            <Text style={styles.probability}>{formatProbability(outcome.probability)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
});

const MarketAccordionHeader = memo(({ sectionKey, title, count, isExpanded, onToggle }) => (
  <View style={[styles.accordion, isExpanded && styles.expandedAccordion]}>
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
      onPress={() => onToggle(sectionKey)}
      style={styles.accordionHeader}
    >
      <Text style={styles.accordionTitle}>{title}</Text>
      <Text style={styles.accordionMeta}>{count} {isExpanded ? "−" : "+"}</Text>
    </Pressable>
  </View>
));

const EventPage = () => {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const [event, setEvent] = useState(null);
  const [selectedTab, setSelectedTab] = useState("gameLines");
  const [expandedGroups, setExpandedGroups] = useState({ "gameLines:spread": true });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [hasLiveUpdateError, setHasLiveUpdateError] = useState(false);

  const markets = useMemo(() => (Array.isArray(event?.markets) ? event.markets : []), [event]);
  const moneylineMarket = useMemo(
    () => markets.find((market) => isMoneylineMarket(market) && !getMoneylinePeriod(market)),
    [markets]
  );
  const marketsByGroup = useMemo(() => markets.reduce((groups, market) => {
    const { tab, group } = getMarketGroup(market);
    const key = `${tab}:${group}`;
    groups[key] = [...(groups[key] || []), market];
    return groups;
  }, {}), [markets]);
  const hasMarketsInSelectedTab = markets.some((market) => getMarketGroup(market).tab === selectedTab);
  const marketListData = useMemo(() => {
    const rows = [];

    MARKET_GROUPS[selectedTab].forEach((group) => {
      const groupMarkets = marketsByGroup[`${selectedTab}:${group.id}`] || [];
      const isMoneylineGroup = selectedTab === "gameLines" && group.id === "moneyline";
      if (groupMarkets.length === 0 && !isMoneylineGroup) return;

      const sectionKey = `${selectedTab}:${group.id}`;
      const isExpanded = Boolean(expandedGroups[sectionKey]);
      const periodMarkets = isMoneylineGroup
        ? MONEYLINE_PERIODS.filter((period) =>
            groupMarkets.some((market) => getMoneylinePeriod(market)?.id === period.id)
          )
        : [];
      rows.push({
        id: `${sectionKey}:header`,
        type: "header",
        sectionKey,
        title: group.label,
        isExpanded,
        count: isMoneylineGroup
          ? `${periodMarkets.length} periods`
          : `${groupMarkets.length} ${groupMarkets.length === 1 ? "market" : "markets"}`,
      });

      if (!isExpanded) return;

      if (isMoneylineGroup) {
        if (periodMarkets.length === 0) {
          rows.push({ id: `${sectionKey}:empty`, type: "empty" });
        }
        else {
          periodMarkets.forEach((period) => {
            rows.push({
              id: `${sectionKey}:period:${period.id}`,
              type: "market",
              period,
              market: groupMarkets.find((market) => getMoneylinePeriod(market)?.id === period.id),
            });
          });
        }
      }
      else {
        groupMarkets.forEach((market) => {
          rows.push({
            id: `${sectionKey}:market:${market.id}`,
            type: "market",
            market,
          });
        });
      }

      rows.push({ id: `${sectionKey}:footer`, type: "footer" });
    });

    return rows;
  }, [expandedGroups, marketsByGroup, selectedTab]);

  const toggleGroup = useCallback((sectionKey) => {
    setExpandedGroups((current) => ({
      ...current,
      [sectionKey]: !current[sectionKey],
    }));
  }, []);

  const renderMarketItem = useCallback(({ item }) => {
    if (item.type === "header") {
      return (
        <MarketAccordionHeader
          sectionKey={item.sectionKey}
          title={item.title}
          count={item.count}
          isExpanded={item.isExpanded}
          onToggle={toggleGroup}
        />
      );
    }

    if (item.type === "footer") {
      return <View style={styles.accordionFooter} />;
    }

    if (item.type === "empty") {
      return (
        <View style={styles.marketItem}>
          <Text style={styles.emptyMarkets}>No period-specific moneyline markets available.</Text>
        </View>
      );
    }

    return (
      <MarketRow
        market={item.market}
        period={item.period}
        moneylineMarket={item.period ? moneylineMarket : undefined}
      />
    );
  }, [moneylineMarket, toggleGroup]);

  useEffect(() => {
    const controller = new AbortController();
    let isActive = true;
    let didTimeOut = false;
    let timeoutId;

    const loadEvent = async () => {
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          didTimeOut = true;
          controller.abort();
          reject(new Error("EVENT_REQUEST_TIMEOUT"));
        }, 20000);
      });

      try {
        const { data } = await Promise.race([
          apiRequest(`/events/${id}`, { signal: controller.signal }),
          timeout,
        ]);
        if (isActive) {
          setEvent(data?.event || null);
          setLoadError(data?.event ? null : "The event could not be found.");
        }
      }
      catch (error) {
        if (isActive) {
          setLoadError(didTimeOut
            ? "The event request timed out. Check your connection and try again."
            : error.message || "Unable to load event. Please try again.");
        }
      }
      finally {
        clearTimeout(timeoutId);
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    loadEvent();
    return () => {
      isActive = false;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [id, loadAttempt]);

  useFocusEffect(
    useCallback(() => {
      if (isLoading) {
        return;
      }

      let isActive = true;

      //helper to update data in state
      const onUpdate = (update) => {
        setEvent(currentEvent => {
          if (!currentEvent || String(currentEvent.id) !== String(update.eventId)) {
            return currentEvent;
          }

          return {
            ...currentEvent,
            markets: currentEvent.markets?.map((market) => {
              if (!market.outcomes?.some((outcome) => String(outcome.id) === String(update.outcomeId))) {
                return market;
              }

              return {
                ...market,
                outcomes: market.outcomes.map((outcome) => (
                  String(outcome.id) === String(update.outcomeId)
                    ? { ...outcome, probability: update.probability }
                    : outcome
                )),
              };
            }),
          };
        });
      };

      //helper to update live update error state
      const onStatusChange = (error) => setHasLiveUpdateError(Boolean(error));

      //helper to fetch fresh event data
      const onConnected = async () => {
        const { data } = await apiRequest(`/events/${id}`);
        if (isActive) {
          setEvent(data.event);
        }
      };

      //function to start the WebSocket subscription and return the cleanup
      const unsubscribe = subscribeToLiveUpdates(onUpdate, onStatusChange, onConnected);

      //called when the screen loses focus
      return () => {
        isActive = false;
        unsubscribe();
      };
    }, [id, isLoading])
  );

  if (isLoading) {
    return <ActivityIndicator style={styles.centered} />
  }

  if (loadError || !event) {
    return (
      <View style={styles.centered}>
        <Text style={styles.loadError}>{loadError || "Unable to load event."}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setIsLoading(true);
            setLoadError(null);
            setLoadAttempt((attempt) => attempt + 1);
          }}
          style={styles.retryButton}
        >
          <Text style={styles.retryButtonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <FlatList
      contentContainerStyle={styles.container}
      keyExtractor={getMarketKey}
      data={marketListData}
      extraData={expandedGroups}
      renderItem={renderMarketItem}
      ListHeaderComponent={
        <View>
          <Pressable onPress={() => router.back()}>
            <Text style={styles.back}>Back</Text>
          </Pressable>
          <Text style={styles.title}>{event.title}</Text>
          <Text style={styles.status}>Status: {event.status}</Text>
          {hasLiveUpdateError && <Text style={styles.liveUpdateError}>Live updates disconnected. Reconnecting...</Text>}
          {moneylineMarket && (
            <View style={styles.market}>
              <Text style={styles.sectionTitle}>Moneyline</Text>
              <View style={styles.outcomes}>
                {moneylineMarket.outcomes?.map((outcome) => (
                  <View key={outcome.id} style={styles.outcome}>
                    <Text style={styles.outcomeLabel}>{getOutcomeLabel(outcome)}</Text>
                    <Text style={styles.moneylineOutcome}>{formatProbability(outcome.probability)}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
          <Text style={styles.description}>{event.description || 'No description available.'}</Text>
          <Text style={styles.sectionTitle}>Markets</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs}>
            {MARKET_TABS.map((tab) => (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: selectedTab === tab.id }}
                onPress={() => setSelectedTab(tab.id)}
                style={[styles.tab, selectedTab === tab.id && styles.selectedTab]}
              >
                <Text style={[styles.tabText, selectedTab === tab.id && styles.selectedTabText]}>{tab.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {!hasMarketsInSelectedTab && (
            <Text style={styles.emptyMarkets}>No markets available in this section.</Text>
          )}
        </View>
      }
    />
  );
};

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: '600',
    marginVertical: 20,
  },
  back: {
    color: "#2563EB",
    fontSize: 16,
  },
  status: {
    color: "#6B7280",
  },
  container: {
    padding: 20,
  },
  market: {
    backgroundColor: "#F9FAFB",
    borderRadius: 12,
    padding: 16,
    borderTopColor: '#E5E7EB',
    borderTopWidth: 1,
    marginTop: 20,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
  },
  moneylineOutcome: {
    color: "#111827",
    fontSize: 16,
    fontWeight: "700",
  },
  outcomes: {
    gap: 8,
  },
  outcome: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#E5E7EB",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  outcomeLabel: {
    color: "#374151",
    flex: 1,
    fontSize: 14,
    marginRight: 12,
  },
  description: {
    borderTopColor: '#E5E7EB',
    borderTopWidth: 1,
    color: "#4B5563",
    marginBottom: 24,
    marginTop: 20,
    paddingTop: 12,
  },
  tabs: {
    flexGrow: 0,
    marginBottom: 16,
  },
  tab: {
    borderColor: "#D1D5DB",
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  selectedTab: {
    backgroundColor: "#111827",
    borderColor: "#111827",
  },
  tabText: {
    color: "#374151",
    fontSize: 14,
    fontWeight: "600",
  },
  selectedTabText: {
    color: "#FFFFFF",
  },
  accordion: {
    borderColor: "#E5E7EB",
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 10,
    overflow: "hidden",
  },
  expandedAccordion: {
    borderBottomWidth: 0,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    marginBottom: 0,
  },
  accordionFooter: {
    borderBottomColor: "#E5E7EB",
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    borderBottomWidth: 1,
    borderLeftColor: "#E5E7EB",
    borderLeftWidth: 1,
    borderRightColor: "#E5E7EB",
    borderRightWidth: 1,
    marginBottom: 10,
    height: 0,
  },
  accordionHeader: {
    alignItems: "center",
    backgroundColor: "#F9FAFB",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  accordionTitle: {
    color: "#111827",
    fontSize: 16,
    fontWeight: "600",
  },
  accordionMeta: {
    color: "#6B7280",
    fontSize: 13,
  },
  marketItem: {
    backgroundColor: "#FFFFFF",
    borderLeftColor: "#E5E7EB",
    borderLeftWidth: 1,
    borderRightColor: "#E5E7EB",
    borderRightWidth: 1,
    borderTopColor: "#E5E7EB",
    borderTopWidth: 1,
    padding: 12,
  },
  marketQuestion: {
    color: "#374151",
    fontSize: 14,
    fontWeight: "500",
    marginBottom: 10,
  },
  periodTitle: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 10,
  },
  probability: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "600",
  },
  emptyMarkets: {
    color: "#6B7280",
    paddingVertical: 16,
  },
  loadError: {
    color: "#B91C1C",
    marginBottom: 16,
    textAlign: "center",
  },
  retryButton: {
    backgroundColor: "#111827",
    borderRadius: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
  liveUpdateError: {
    color: '#B91C1C',
    marginTop: 12,
  },
});

export default EventPage;