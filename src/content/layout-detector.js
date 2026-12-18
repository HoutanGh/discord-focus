(function attachLayoutDetector(root) {
  "use strict";

  const namespace = root.DiscordFocus || {};

  const ATTR_ACTIVE = "data-discord-focus-active";
  const ATTR_HIDDEN = "data-discord-focus-hidden";
  const ATTR_LAYOUT = "data-discord-focus-layout";
  const ATTR_PROTECTED = "data-discord-focus-protected";
  const ATTR_ROOT = "data-discord-focus-root";

  const MESSAGE_LIST_SELECTORS = [
    '[data-list-id="chat-messages"]',
    '[data-list-id^="chat-messages"]',
    '[role="log"][aria-live]'
  ];

  const COMPOSER_SELECTORS = [
    '[class^="channelTextArea_"]',
    '[class*=" channelTextArea_"]',
    'form [role="textbox"][contenteditable="true"]',
    '[data-slate-editor="true"][contenteditable="true"]'
  ];

  const TRANSIENT_SELECTORS = [
    '[role="dialog"]',
    '[aria-modal="true"]',
    '[data-list-id="quick-switcher-results"]',
    '[class^="popout_"]',
    '[class*=" popout_"]',
    '[class^="menu_"]',
    '[class*=" menu_"]',
    '[class^="quickSwitcher_"]',
    '[class*=" quickSwitcher_"]'
  ];

  function uniqueElements(items) {
    return [...new Set(items.filter((item) => item && item.nodeType === 1))];
  }

  // One pass over the page per selector group, rather than one per selector.
  function queryAll(documentRef, selectors) {
    return [...documentRef.querySelectorAll(selectors.join(", "))];
  }

  function classList(element) {
    if (!element || typeof element.className !== "string") {
      return [];
    }
    return element.className.split(/\s+/).filter(Boolean);
  }

  function hasClassPrefix(element, prefix) {
    return classList(element).some((name) => name.startsWith(prefix));
  }

  function hasAnyClassPrefix(element, prefixes) {
    return prefixes.some((prefix) => hasClassPrefix(element, prefix));
  }

  function hasAllClassPrefixes(element, prefixes) {
    return prefixes.every((prefix) => hasClassPrefix(element, prefix));
  }

  // Let the browser's selector engine narrow the search before the exact
  // class-name check, instead of splitting every class attribute on the page.
  const prefixSelectors = new Map();

  function prefixSelector(prefixes) {
    const key = prefixes.join(" ");
    let selector = prefixSelectors.get(key);
    if (selector === undefined) {
      selector = prefixes.map((prefix) => `[class*="${prefix}"]`).join(", ");
      prefixSelectors.set(key, selector);
    }
    return selector;
  }

  function findByClassPrefix(scope, prefixes) {
    return [...scope.querySelectorAll(prefixSelector(prefixes))].filter((element) => {
      return hasAnyClassPrefix(element, prefixes);
    });
  }

  function closestByClassPrefix(element, prefixes, stopAt) {
    let current = element;
    while (current && current.nodeType === 1 && current !== stopAt) {
      if (hasAnyClassPrefix(current, prefixes)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function closestTag(element, tagName) {
    let current = element;
    const expected = tagName.toUpperCase();
    while (current && current.nodeType === 1) {
      if (current.tagName === expected) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function isRelatedToProtected(candidate, protectedNodes) {
    return protectedNodes.some((node) => {
      return candidate === node || candidate.contains(node) || node.contains(candidate);
    });
  }

  function canHide(candidate, protectedNodes, documentRef) {
    if (!candidate || candidate.nodeType !== 1) {
      return false;
    }

    const rootElement = documentRef.documentElement;
    if (candidate === rootElement || candidate === documentRef.body) {
      return false;
    }

    return !isRelatedToProtected(candidate, protectedNodes);
  }

  function composerContainerFor(anchor) {
    return closestByClassPrefix(anchor, ["channelTextArea_"])
      || closestTag(anchor, "form")
      || anchor;
  }

  function findMessageLists(documentRef) {
    return uniqueElements(queryAll(documentRef, MESSAGE_LIST_SELECTORS));
  }

  function findComposers(documentRef) {
    return uniqueElements(queryAll(documentRef, COMPOSER_SELECTORS).map(composerContainerFor));
  }

  function findTransientProtectedNodes(documentRef) {
    return uniqueElements(queryAll(documentRef, TRANSIENT_SELECTORS));
  }

  function findFirstSafeCandidate(candidates, protectedNodes, documentRef) {
    return candidates.find((candidate) => canHide(candidate, protectedNodes, documentRef)) || null;
  }

  function findServerRailCandidates(documentRef) {
    const guildList = documentRef.querySelector('ul[data-list-id="guildsnav"]');
    if (!guildList) {
      return [];
    }

    return uniqueElements([
      closestByClassPrefix(guildList, ["guilds_"]),
      guildList.parentElement,
      closestTag(guildList, "nav"),
      guildList
    ]);
  }

  function findSidebarContainer(sidebarList) {
    let current = sidebarList;
    let best = sidebarList;
    let depth = 0;

    while (current && current.nodeType === 1 && depth < 6) {
      if (
        hasAnyClassPrefix(current, ["sidebar_", "sidebarList_"])
        || current.tagName === "ASIDE"
        || current.getAttribute("role") === "navigation"
      ) {
        best = current;
      }

      current = current.parentElement;
      depth += 1;
    }

    return best;
  }

  function findChannelSidebars(documentRef) {
    return uniqueElements(
      findByClassPrefix(documentRef, ["sidebarList_"]).map(findSidebarContainer)
    );
  }

  function findConversationRoots(messageLists, composers) {
    const anchors = [...messageLists, ...composers];
    return uniqueElements(anchors.map((anchor) => {
      const chatRoot = closestByClassPrefix(anchor, ["chat_", "threadSidebar_"]);
      if (chatRoot) {
        return chatRoot;
      }

      const contentRoot = closestByClassPrefix(anchor, ["chatContent_"]);
      return contentRoot && contentRoot.parentElement ? contentRoot.parentElement : contentRoot;
    }));
  }

  function findHeaders(roots) {
    return uniqueElements(roots.flatMap((rootNode) => {
      return rootNode ? [...rootNode.querySelectorAll("header")] : [];
    }));
  }

  function hasDescendantWithClassPrefix(element, prefixes) {
    return findByClassPrefix(element, prefixes).length > 0;
  }

  function findRootTitleBars(roots) {
    return uniqueElements(roots.flatMap((rootNode) => {
      if (!rootNode) {
        return [];
      }

      return findByClassPrefix(rootNode, ["title_"]).filter((element) => {
        return hasAnyClassPrefix(element, ["container_"])
          && hasDescendantWithClassPrefix(element, ["children_", "toolbar_", "upperContainer_"]);
      });
    }));
  }

  function findNewMessageBars(roots) {
    return uniqueElements(roots.flatMap((rootNode) => {
      if (!rootNode) {
        return [];
      }

      return findByClassPrefix(rootNode, ["newMessagesBar_"]).filter((element) => {
        return hasAllClassPrefixes(element, ["newMessagesBar_", "barBase_"]);
      });
    }));
  }

  function findPageHeaders(documentRef) {
    const mount = documentRef.querySelector("#app-mount") || documentRef.body;
    return uniqueElements([...mount.querySelectorAll("header")]);
  }

  function findPersistentTopBars(documentRef, roots) {
    return uniqueElements(findByClassPrefix(documentRef, ["bar_"]).filter((element) => {
      const inConversationRoot = roots.some((rootNode) => rootNode && rootNode.contains(element));
      return !inConversationRoot
        && !closestTag(element, "nav")
        && closestByClassPrefix(element, ["base_"]);
    }));
  }

  function findTitleBarGridContainers(roots, topBars) {
    return uniqueElements(topBars.map((topBar) => {
      const gridContainer = closestByClassPrefix(topBar, ["base_"]);
      if (!gridContainer) {
        return null;
      }

      const ownsConversation = roots.some((rootNode) => {
        return rootNode && gridContainer.contains(rootNode);
      });
      const outsideConversation = roots.every((rootNode) => {
        return !rootNode || !rootNode.contains(topBar);
      });

      return ownsConversation && outsideConversation ? gridContainer : null;
    }));
  }

  function findMemberPanels(documentRef) {
    return uniqueElements(findByClassPrefix(documentRef, [
      "membersWrap_",
      "nowPlayingColumn_",
      "profilePanel_"
    ]));
  }

  function markerValue(reason) {
    return reason.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  }

  function addHideCandidate(map, reason, candidate, protectedNodes, documentRef) {
    if (canHide(candidate, protectedNodes, documentRef)) {
      map.set(candidate, reason);
    }
  }

  function shouldHideReason(reason, options) {
    if (reason === "serverRail" || reason === "channelSidebar") {
      return options.hideNavigation !== false;
    }
    if (reason === "composer") {
      return options.hideComposer !== false;
    }
    return true;
  }

  function detectLayout(documentRef) {
    const messageLists = findMessageLists(documentRef);
    const composers = findComposers(documentRef);
    const transientNodes = findTransientProtectedNodes(documentRef);
    const protectedNodes = uniqueElements([...messageLists, ...transientNodes]);

    if (messageLists.length === 0 || composers.length === 0) {
      return {
        supported: false,
        status: "unsupported",
        rootNodes: [],
        layoutNodes: [],
        protectedNodes,
        hiddenNodes: [],
        hiddenReasons: []
      };
    }

    const hidden = new Map();
    const roots = findConversationRoots(messageLists, composers);
    const topBars = findPersistentTopBars(documentRef, roots);
    const layoutNodes = findTitleBarGridContainers(roots, topBars);

    addHideCandidate(
      hidden,
      "serverRail",
      findFirstSafeCandidate(findServerRailCandidates(documentRef), protectedNodes, documentRef),
      protectedNodes,
      documentRef
    );

    findChannelSidebars(documentRef).forEach((sidebar) => {
      addHideCandidate(hidden, "channelSidebar", sidebar, protectedNodes, documentRef);
    });

    uniqueElements([
      ...findHeaders(roots),
      ...findRootTitleBars(roots),
      ...findPageHeaders(documentRef),
      ...topBars
    ]).forEach((header) => {
      addHideCandidate(hidden, "header", header, protectedNodes, documentRef);
    });

    findMemberPanels(documentRef).forEach((panel) => {
      addHideCandidate(hidden, "memberPanel", panel, protectedNodes, documentRef);
    });

    findNewMessageBars(roots).forEach((bar) => {
      addHideCandidate(hidden, "newMessagesBar", bar, protectedNodes, documentRef);
    });

    composers.forEach((composer) => {
      addHideCandidate(hidden, "composer", composer, protectedNodes, documentRef);
    });

    const hiddenNodes = [...hidden.keys()];
    const hiddenReasons = [...hidden.values()];
    const expectedReasons = ["serverRail", "channelSidebar", "header"];
    const foundRequiredReasons = expectedReasons.filter((reason) => hiddenReasons.includes(reason));
    const status = hiddenNodes.length === 0
      ? "supported-no-hide-targets"
      : foundRequiredReasons.length < expectedReasons.length
        ? "partial"
        : "active";

    return {
      supported: true,
      status,
      rootNodes: roots,
      layoutNodes,
      protectedNodes,
      hiddenNodes,
      hiddenReasons
    };
  }

  function clearFocusMarkers(documentRef) {
    documentRef.documentElement.removeAttribute(ATTR_ACTIVE);
    documentRef.querySelectorAll(`[${ATTR_HIDDEN}], [${ATTR_LAYOUT}], [${ATTR_PROTECTED}], [${ATTR_ROOT}]`).forEach((node) => {
      node.removeAttribute(ATTR_HIDDEN);
      node.removeAttribute(ATTR_LAYOUT);
      node.removeAttribute(ATTR_PROTECTED);
      node.removeAttribute(ATTR_ROOT);
    });
  }

  // Write only the markers that changed. Clearing and re-adding every marker
  // (and the page-wide active flag) made Firefox restyle all of Discord on
  // each pass, even when nothing had moved.
  function syncMarker(documentRef, name, wanted) {
    documentRef.querySelectorAll(`[${name}]`).forEach((node) => {
      if (!wanted.has(node)) {
        node.removeAttribute(name);
      }
    });
    wanted.forEach((value, node) => {
      if (node.getAttribute(name) !== value) {
        node.setAttribute(name, value);
      }
    });
  }

  function markerMap(nodes, value) {
    return new Map(nodes.map((node) => [node, value]));
  }

  function applyFocus(documentRef, options = {}) {
    const result = detectLayout(documentRef);
    if (!result.supported) {
      clearFocusMarkers(documentRef);
      return result;
    }

    syncMarker(documentRef, ATTR_PROTECTED, markerMap(result.protectedNodes, "true"));
    syncMarker(documentRef, ATTR_ROOT, markerMap(result.rootNodes, "conversation"));
    syncMarker(documentRef, ATTR_LAYOUT, markerMap(result.layoutNodes, "title-bar-grid"));

    const hiddenEntries = result.hiddenNodes.map((node, index) => {
      return [node, result.hiddenReasons[index]];
    }).filter(([, reason]) => shouldHideReason(reason, options));
    const hiddenNodes = hiddenEntries.map(([node]) => node);
    const hiddenReasons = hiddenEntries.map(([, reason]) => reason);

    syncMarker(documentRef, ATTR_HIDDEN, new Map(hiddenEntries.map(([node, reason]) => {
      return [node, markerValue(reason)];
    })));

    if (documentRef.documentElement.getAttribute(ATTR_ACTIVE) !== "true") {
      documentRef.documentElement.setAttribute(ATTR_ACTIVE, "true");
    }
    return {
      ...result,
      hiddenNodes,
      hiddenReasons
    };
  }

  const exported = {
    ATTR_ACTIVE,
    ATTR_HIDDEN,
    ATTR_LAYOUT,
    ATTR_PROTECTED,
    ATTR_ROOT,
    applyFocus,
    clearFocusMarkers,
    detectLayout,
    hasClassPrefix
  };

  namespace.layoutDetector = exported;
  root.DiscordFocus = namespace;

  if (typeof module === "object" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
