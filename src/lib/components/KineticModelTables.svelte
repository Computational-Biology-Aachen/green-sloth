<!--
 @component
 Read-only reference tables for a model, derived purely from a KineticModelBuilder.
 Accordions: Variables, Parameters, Derived (assignments), Reactions, Events.
-->
<script lang="ts">
  import { Accordion, Math } from "@computational-biology-aachen/design";
  import {
    getTexNames,
    stoichToTex,
    type KineticModelBuilder,
  } from "@computational-biology-aachen/mxlweb-core";
  import { Base } from "@computational-biology-aachen/mxlweb-core/mathml";

  let { model }: { model: KineticModelBuilder } = $props();

  const texNames = $derived(
    getTexNames(
      model.variables,
      model.parameters,
      model.assignments,
      model.reactions,
      model.data,
    ),
  );

  function sym(id: string): string {
    return texNames.get(id) ?? id;
  }

  function valueTex(value: number | Base): string | null {
    return value instanceof Base ? value.toTex(texNames) : null;
  }
</script>

{#snippet symCell(id: string)}
  <td class="sym">
    <Math
      tex={sym(id)}
      display={false}
    />
  </td>
{/snippet}

{#if model.variables.size > 0}
  <Accordion title="Variables">
    <!-- Focusable so keyboard users can scroll the overflowing table. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="table-wrap"
      role="region"
      aria-label="Variables table"
      tabindex="0"
    >
      <table>
        <thead>
          <tr><th>Symbol</th><th>ID</th><th>Initial value</th><th>Unit</th></tr>
        </thead>
        <tbody>
          {#each model.variables as [id, vari] (id)}
            <tr>
              {@render symCell(id)}
              <td class="id">{id}</td>
              <td class="num">
                {#if valueTex(vari.value)}
                  <Math
                    tex={valueTex(vari.value)!}
                    display={false}
                  />
                {:else}
                  {vari.value}
                {/if}
              </td>
              <td class="unit">
                {#if vari.unit}
                  <Math
                    tex={vari.unit.toTex(model.customUnits)}
                    display={false}
                  />
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Accordion>
{/if}

{#if model.parameters.size > 0}
  <Accordion title="Parameters">
    <!-- Focusable so keyboard users can scroll the overflowing table. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="table-wrap"
      role="region"
      aria-label="Parameters table"
      tabindex="0"
    >
      <table>
        <thead>
          <tr><th>Symbol</th><th>ID</th><th>Value</th><th>Unit</th></tr>
        </thead>
        <tbody>
          {#each model.parameters as [id, par] (id)}
            <tr>
              {@render symCell(id)}
              <td class="id">{id}</td>
              <td class="num">{par.value}</td>
              <td class="unit">
                {#if par.unit}
                  <Math
                    tex={par.unit.toTex(model.customUnits)}
                    display={false}
                  />
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Accordion>
{/if}

{#if model.assignments.size > 0}
  <Accordion title="Derived quantities">
    <!-- Focusable so keyboard users can scroll the overflowing table. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="table-wrap"
      role="region"
      aria-label="Derived quantities table"
      tabindex="0"
    >
      <table>
        <thead>
          <tr><th>Symbol</th><th>ID</th><th>Equation</th><th>Unit</th></tr>
        </thead>
        <tbody>
          {#each model.assignments as [id, ass] (id)}
            <tr>
              {@render symCell(id)}
              <td class="id">{id}</td>
              <td class="eq">
                <Math
                  tex={`${sym(id)} = ${ass.fn.toTex(texNames)}`}
                  display={false}
                />
              </td>
              <td class="unit">
                {#if ass.unit}
                  <Math
                    tex={ass.unit.toTex(model.customUnits)}
                    display={false}
                  />
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Accordion>
{/if}

{#if model.reactions.size > 0}
  <Accordion title="Reactions">
    <!-- Focusable so keyboard users can scroll the overflowing table. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="table-wrap"
      role="region"
      aria-label="Reactions table"
      tabindex="0"
    >
      <table>
        <thead>
          <tr>
            <th>Symbol</th><th>ID</th><th>Rate</th><th>Stoichiometry</th><th>
              Unit
            </th>
          </tr>
        </thead>
        <tbody>
          {#each model.reactions as [id, rxn] (id)}
            <tr>
              {@render symCell(id)}
              <td class="id">{id}</td>
              <td class="eq">
                <Math
                  tex={rxn.fn.toTex(texNames)}
                  display={false}
                />
              </td>
              <td class="eq">
                <Math
                  tex={stoichToTex(rxn.stoichiometry, texNames)}
                  display={false}
                />
              </td>
              <td class="unit">
                {#if rxn.unit}
                  <Math
                    tex={rxn.unit.toTex(model.customUnits)}
                    display={false}
                  />
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Accordion>
{/if}

{#if model.events.size > 0}
  <Accordion title="Events">
    <!-- Focusable so keyboard users can scroll the overflowing table. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="table-wrap"
      role="region"
      aria-label="Events table"
      tabindex="0"
    >
      <table>
        <thead>
          <tr><th>Event</th><th>When</th><th>Assignments</th></tr>
        </thead>
        <tbody>
          {#each model.eventTex() as event (event.id)}
            <tr>
              <td>{event.name}</td>
              <td class="eq">
                <Math
                  tex={event.when}
                  display={false}
                />
              </td>
              <td class="eq">
                {#each event.assignments as assignment (assignment)}
                  <div>
                    <Math
                      tex={assignment}
                      display={false}
                    />
                  </div>
                {/each}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Accordion>
{/if}

<style>
  .table-wrap {
    padding: var(--space-2);
    overflow-x: auto;
  }

  table {
    border-collapse: collapse;
    width: 100%;
    font-size: var(--text-sm);
  }

  th,
  td {
    vertical-align: middle;
    border-bottom: 1px solid var(--color-border);
    padding: 0.35rem 0.75rem;
    text-align: left;
  }

  th {
    background: var(--color-surface);
    font-weight: var(--weight-semibold);
    white-space: nowrap;
  }

  .id {
    color: var(--color-text-muted);
    font-size: var(--text-callout);
    font-family: var(--font-mono);
  }

  .num {
    font-variant-numeric: tabular-nums;
  }
</style>
